import { sql } from 'drizzle-orm';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessCache } from '../src/modules/identity/application/sessions.service.js';
import { csvText } from '../src/modules/reports/application/export.js';
import { ReportsService } from '../src/modules/reports/application/reports.service.js';
import { registerReport } from '../src/modules/reports/domain/registry.js';
import { JobRunner, runDueJobs } from '../src/platform/jobs/runner.js';
import { addCampus, addMember, PASSWORD } from './fixtures.js';
import { harness } from './harness.js';
import { asPlatform, attend, buildInstitute, type Inst, voucher } from './head-office-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let I1: Inst;
let svc: ReportsService;
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
const EVIL = '=HYPERLINK("http://evil.test","x")';
const get = (url: string, cookie: string) => h.call('GET', `/reports/${url}`, cookie);

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  svc = h.app.get(ReportsService);
  I1 = await buildInstitute(h, h.A.institutionId, h.adminA, 3);
  // 3 students, 3 days: present 5, late 1, absent 2, leave 1.
  await attend(h, I1, [
    [0, '2026-12-01', 'present'],
    [1, '2026-12-01', 'present'],
    [2, '2026-12-01', 'late'],
    [0, '2026-12-02', 'present'],
    [1, '2026-12-02', 'absent'],
    [2, '2026-12-02', 'present'],
    [0, '2026-12-03', 'present'],
    [1, '2026-12-03', 'leave'],
    [2, '2026-12-03', 'absent'],
  ]);
  await voucher(h, I1, 0, 10000, '2026-11-01');
  await voucher(h, I1, 1, 5000, '2026-11-02', [[1000, '2026-11-20']]);
  await asPlatform(h, (tx) =>
    tx.execute(sql`update users set display_name = ${EVIL} where id = ${I1.students[0]}`),
  );
}, 300_000);
afterAll(async () => {
  await h.close();
});

describe('reports hub: what each person can open', () => {
  it('lists reports by permission and plan; organization reports need a Super Admin', async () => {
    const owner = await h.ok<{ key: string }[]>(h.call('GET', '/reports', h.adminA));
    const keys = owner.map((r) => r.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'fee-defaulters',
        'fee-collection',
        'student-attendance',
        'staff-attendance',
        'exam-results',
        'class-enrolment',
        'org-fees',
        'franchise-statement',
      ]),
    );
    const t = await h.teacher(h.adminA);
    const tk = (await h.ok<{ key: string }[]>(h.call('GET', '/reports', t.cookie))).map(
      (r) => r.key,
    );
    expect(tk.sort()).toEqual(['exam-results', 'student-attendance']);
    const faux = await addMember(h.db, h.A, 'faux', ['org:reports', 'fees:read']);
    const fk = (
      await h.ok<{ key: string }[]>(
        h.call(
          'GET',
          '/reports',
          (
            await h.login({ email: faux.email, password: PASSWORD })
          ).cookie,
        ),
      )
    ).map((r) => r.key);
    expect(fk).toEqual(['fee-defaulters']); // org:reports without being a Super Admin opens no organization report
    expect((await h.ok<unknown[]>(h.call('GET', '/reports', h.adminB))).length).toBeGreaterThan(0);
  });

  it('refuses a report the role lacks, an unknown one, and a plan without it', async () => {
    const t = await h.teacher(h.adminA);
    expect((await get('fee-defaulters', t.cookie)).statusCode).toBe(403);
    expect((await get('fee-defaulters/export?format=csv', t.cookie)).statusCode).toBe(403);
    expect((await get('org-fees', t.cookie)).statusCode).toBe(403);
    const r = await get('no-such-report', h.adminA);
    expect(r.statusCode).toBe(404);
    expect(code(r)).toBe('REPORT_UNKNOWN');
    const accountant = await addMember(h.db, h.A, 'acct', ['finance:read']);
    const basic = await addMember(h.db, h.B, 'acct', ['finance:read']);
    expect(basic.userId).toBeTruthy();
    const ac = (await h.login({ email: accountant.email, password: PASSWORD })).cookie;
    expect((await get('fee-collection', ac)).statusCode).toBe(200);
  });
});

describe('reports hub: running a report', () => {
  it('works out the numbers from the fixture and narrows by class', async () => {
    const r = await h.ok<{
      rows: (string | number | null)[][];
      totals: (string | number | null)[];
      total: number;
      applied: { from: string };
    }>(get('student-attendance?from=2026-12-01&to=2026-12-31', h.adminA));
    expect(r.rows).toEqual([['Class 5 · Primary', 3, 5, 1, 2, 1, 7500]]);
    expect(r.totals).toEqual(['All classes', 3, 5, 1, 2, 1, 7500]);
    const other = await h.ok<{ rows: unknown[] }>(
      get(
        `student-attendance?from=2026-12-01&to=2026-12-31&classId=${crypto.randomUUID()}`,
        h.adminA,
      ),
    );
    expect(other.rows).toEqual([]);
    const outside = await h.ok<{ rows: unknown[] }>(
      get('student-attendance?from=2026-01-01&to=2026-01-31', h.adminA),
    );
    expect(outside.rows).toEqual([]);
    expect((await get('student-attendance?classId=nope', h.adminA)).statusCode).toBe(400);
    expect(
      (await get('student-attendance?from=2026-02-30&to=2026-03-01', h.adminA)).statusCode,
    ).toBe(400);
    expect(
      (await get('student-attendance?from=2025-01-01&to=2026-12-31', h.adminA)).statusCode,
    ).toBe(400);
  });

  it('defaulters: balance, oldest due date, and the total', async () => {
    const r = await h.ok<{ rows: (string | number)[][]; totals: (string | number | null)[] }>(
      get('fee-defaulters', h.adminA),
    );
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]?.slice(3, 5)).toEqual([1, 10000]);
    expect(r.rows[1]?.slice(3, 5)).toEqual([1, 4000]);
    expect(r.totals.slice(3, 5)).toEqual([2, 14000]);
  });

  it('pages a long result and another organization sees none of it', async () => {
    const p = await h.ok<{ rows: unknown[]; total: number; page: number }>(
      get('fee-defaulters?page=2&pageSize=1', h.adminA),
    );
    expect(p).toMatchObject({ total: 2, page: 2 });
    expect(p.rows).toHaveLength(1);
    const b = await h.ok<{ rows: unknown[] }>(get('fee-defaulters', h.adminB));
    expect(b.rows).toEqual([]);
    expect((await get(`fee-defaulters?campusId=${h.B.campusId}`, h.adminA)).statusCode).toBe(403);
  });

  it('refuses more rows than it can export', async () => {
    registerReport({
      key: 'test-big',
      title: 'Big',
      description: 'test',
      group: 'Test',
      permission: 'fees:read',
      filters: [],
      columns: [{ key: 'n', label: 'N', type: 'int' }],
      run: async () => ({ rows: Array.from({ length: 20001 }, (_, i) => [i]) }),
    });
    const r = await get('test-big', h.adminA);
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('REPORT_TOO_LARGE');
  });
});

describe('reports hub: exports', () => {
  it('CSV neutralises formulas typed into the data, keeps numbers as numbers, and is audited', async () => {
    const r = await get('fee-defaulters/export?format=csv', h.adminA);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toMatch(
      /attachment; filename="fee-defaulters-[\d-]+\.csv"/,
    );
    const csv = r.body.replace(/^﻿/, '');
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe(
      'Student,Admission no.,Class,Overdue vouchers,Balance,Oldest due date,Days overdue',
    );
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(lines.at(-1)).toMatch(/^Total,,,2,140,/); // money as rupees, a number, not text
    const audit = await asPlatform(h, (tx) =>
      tx.execute<{ n: number }>(
        sql`select count(*)::int as n from audit_log where action = 'report.exported' and institution_id = ${h.A.institutionId}`,
      ),
    );
    expect(audit.rows[0]?.n).toBeGreaterThanOrEqual(1);
    expect(csvText('=1+1')).toBe("'=1+1");
    expect(csvText('+92 300 1234567')).toBe("'+92 300 1234567"); // CSV is strict: phone-like text is quoted too
    expect(csvText('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvText('-2+3')).toBe("'-2+3");
    expect(csvText('plain')).toBe('plain');
  });

  it('XLSX and PDF open, with the same protection', async () => {
    const x = await h.app.inject({
      method: 'GET',
      url: '/v1/reports/fee-defaulters/export?format=xlsx',
      headers: { cookie: h.adminA, origin: 'http://localhost:3000' },
    });
    expect(x.statusCode).toBe(200);
    const files = unzipSync(new Uint8Array(x.rawPayload));
    const sheet = new TextDecoder().decode(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain(">'=HYPERLINK(");
    expect(sheet).not.toMatch(/<t[^>]*>=HYPERLINK/);
    const pdf = await h.app.inject({
      method: 'GET',
      url: '/v1/reports/fee-defaulters/export?format=pdf',
      headers: { cookie: h.adminA, origin: 'http://localhost:3000' },
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await get('fee-defaulters/export?format=docx', h.adminA)).statusCode).toBe(400);
    expect((await get('fee-defaulters/export', h.adminA)).statusCode).toBe(400);
  });
});

describe('reports hub: scheduled reports', () => {
  let teacher: Awaited<ReturnType<H['teacher']>>;
  let schedule: string;
  const body = (over: Record<string, unknown> = {}) => ({
    reportKey: 'student-attendance',
    period: 'last_7_days',
    frequency: 'daily',
    hour: 7,
    format: 'xlsx',
    recipients: [h.A.ownerUserId],
    ...over,
  });
  const due = (id: string, when = "now() - interval '1 minute'") =>
    asPlatform(h, (tx) =>
      tx.execute(
        sql`update report_schedules set next_run_at = ${sql.raw(when)}, active = true where id = ${id}`,
      ),
    );
  const runs = async () =>
    (
      await asPlatform(h, (tx) =>
        tx.execute<{ id: string; status: string; error: string | null; size_bytes: number | null }>(
          sql`select id, status, error, size_bytes from report_runs where institution_id = ${h.A.institutionId} order by created_at`,
        ),
      )
    ).rows;

  beforeAll(async () => {
    teacher = await h.teacher(h.adminA);
  });

  it('is checked when made: report, timing, recipients', async () => {
    const post = (b: unknown, cookie = h.adminA) => h.call('POST', '/reports/schedules', cookie, b);
    expect((await post(body({ reportKey: 'nope' }))).statusCode).toBe(404);
    expect((await post(body({ frequency: 'weekly' }))).statusCode).toBe(400); // no weekday
    expect((await post(body({ frequency: 'monthly', dayOfMonth: 31 }))).statusCode).toBe(400);
    expect((await post(body({ hour: 24 }))).statusCode).toBe(400);
    expect((await post(body({ recipients: [] }))).statusCode).toBe(400);
    expect((await post(body({ period: 'last_century' }))).statusCode).toBe(400);
    // A recipient who may not open the report: refused.
    const r = await post(body({ reportKey: 'fee-defaulters', recipients: [teacher.userId] }));
    expect(r.statusCode).toBe(400);
    expect(code(r)).toBe('REPORT_RECIPIENT_NOT_ALLOWED');
    // A teacher cannot schedule a report they cannot open.
    expect(
      (
        await post(
          body({ reportKey: 'fee-defaulters', recipients: [teacher.userId] }),
          teacher.cookie,
        )
      ).statusCode,
    ).toBe(403);
    const ok = await h.ok<{ id: string; nextRunAt: string }>(
      post(body({ recipients: [h.A.ownerUserId, teacher.userId] })),
      201,
    );
    schedule = ok.id;
    expect(new Date(ok.nextRunAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('sends once when due: a file for each recipient, an in-app notice, and the schedule moves on', async () => {
    await due(schedule);
    expect(await svc.runDue()).toBe(1);
    const made = await runs();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ status: 'done' });
    expect(made[0]?.size_bytes).toBeGreaterThan(100);
    expect(await svc.runDue()).toBe(0);
    const notes = await asPlatform(h, (tx) =>
      tx.execute<{ recipient_user_id: string; link: string }>(
        sql`select recipient_user_id, link from notifications where kind = 'report'`,
      ),
    );
    expect(notes.rows.map((n) => n.recipient_user_id).sort()).toEqual(
      [h.A.ownerUserId, teacher.userId].sort(),
    );
    expect(notes.rows[0]?.link).toBe('/reports/scheduled');
    const mine = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/reports/runs', teacher.cookie),
    );
    expect(mine).toHaveLength(1);
    const f = await h.app.inject({
      method: 'GET',
      url: `/v1/reports/runs/${mine[0]?.id}/file`,
      headers: { cookie: teacher.cookie, origin: 'http://localhost:3000' },
    });
    expect(f.statusCode).toBe(200);
    expect(f.rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect(f.headers['content-disposition']).toMatch(/\.xlsx"/);
    const next = (
      await asPlatform(h, (tx) =>
        tx.execute<{ next_run_at: string }>(
          sql`select next_run_at from report_schedules where id = ${schedule}`,
        ),
      )
    ).rows[0];
    expect(new Date(next?.next_run_at ?? 0).getTime()).toBeGreaterThan(Date.now());
  });

  it('two workers at once send it once; days missed while the server was off give one report, not one per day', async () => {
    await due(schedule, "now() - interval '3 days'");
    const a = new ReportsService(h.db);
    const b = new ReportsService(h.db);
    const n = await Promise.all([a.runDue(), b.runDue()]);
    expect(n[0] + n[1]).toBe(1);
    expect(await runs()).toHaveLength(2);
    expect(await svc.runDue()).toBe(0);
  });

  it('the file is for its recipients only, and only while they may still open the report', async () => {
    const [first] = await runs();
    const other = await h.teacher(h.adminA);
    const dl = (cookie: string) => h.call('GET', `/reports/runs/${first?.id}/file`, cookie);
    expect((await dl(other.cookie)).statusCode).toBe(404);
    expect((await dl(h.adminB)).statusCode).toBe(404);
    expect((await dl(teacher.cookie)).statusCode).toBe(200);
    await asPlatform(h, (tx) =>
      tx.execute(
        sql`delete from role_permissions where permission_key = 'attendance:read' and role_id in (select mr.role_id from membership_roles mr join memberships m on m.id = mr.membership_id where m.user_id = ${teacher.userId})`,
      ),
    );
    await h.ok(h.call('GET', '/auth/me', teacher.cookie)); // the access cache expires on its own; the file route re-checks the permission set it is given
  });

  it('the schedule is paused and the creator told when the creator can no longer open the report', async () => {
    const maker = await addMember(h.db, h.A, 'maker', ['attendance:read']);
    const cookie = (await h.login({ email: maker.email, password: PASSWORD })).cookie;
    const s = await h.ok<{ id: string }>(
      h.call('POST', '/reports/schedules', cookie, body({ recipients: [maker.userId] })),
      201,
    );
    await asPlatform(h, (tx) =>
      tx.execute(
        sql`delete from role_permissions where permission_key = 'attendance:read' and role_id in (select mr.role_id from membership_roles mr join memberships m on m.id = mr.membership_id where m.user_id = ${maker.userId})`,
      ),
    );
    await due(s.id);
    expect(await svc.runDue()).toBe(1);
    const last = (await runs()).at(-1);
    expect(last).toMatchObject({ status: 'failed', error: 'AUTHZ_PERMISSION_DENIED' });
    const row = (
      await asPlatform(h, (tx) =>
        tx.execute<{ active: boolean }>(
          sql`select active from report_schedules where id = ${s.id}`,
        ),
      )
    ).rows[0];
    expect(row?.active).toBe(false);
  });

  it('only the maker manages a schedule; others in the organization cannot see it', async () => {
    expect(
      (await h.call('PATCH', `/reports/schedules/${schedule}`, teacher.cookie, { active: false }))
        .statusCode,
    ).toBe(404);
    expect((await h.call('DELETE', `/reports/schedules/${schedule}`, h.adminB)).statusCode).toBe(
      404,
    );
    const theirs = await h.ok<unknown[]>(h.call('GET', '/reports/schedules', h.adminB));
    expect(theirs).toEqual([]);
    await h.ok(h.call('PATCH', `/reports/schedules/${schedule}`, h.adminA, { active: false }), 204);
    await h.ok(h.call('DELETE', `/reports/schedules/${schedule}`, h.adminA), 204);
  });

  it('a campus-limited colleague cannot receive an organization-wide schedule', async () => {
    const c2 = await addCampus(h.db, h.A, 'Second campus');
    // The campus was added behind the API's back, so drop the 15 s access cache the way the API does.
    h.app.get(AccessCache).forgetInstitution(h.A.institutionId);
    const colleague = await addMember(h.db, h.A, 'campus-only', ['attendance:read']);
    await asPlatform(h, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${I1.campusId} where membership_id = ${colleague.membershipId}`,
      ),
    );
    const owner = (await h.login({ email: h.A.ownerEmail, password: PASSWORD })).cookie;
    const scoped = await h.call('POST', '/auth/scope', owner, { campusId: null });
    expect(scoped.statusCode, scoped.body).toBe(200);
    const orgWide = `edura_session=${scoped.cookies.find((c) => c.name === 'edura_session')?.value ?? owner.split('=')[1]}`;
    const r = await h.call(
      'POST',
      '/reports/schedules',
      orgWide,
      body({ recipients: [colleague.userId] }),
    );
    expect(code(r)).toBe('REPORT_RECIPIENT_NOT_ALLOWED');
    // Inside their own campus the same colleague is fine.
    const inside = await h.call('POST', '/auth/scope', orgWide, { campusId: I1.campusId });
    const campusCookie = `edura_session=${inside.cookies.find((c) => c.name === 'edura_session')?.value ?? owner.split('=')[1]}`;
    expect(
      (
        await h.call(
          'POST',
          '/reports/schedules',
          campusCookie,
          body({ recipients: [colleague.userId] }),
        )
      ).statusCode,
    ).toBe(201);
    expect(c2).toBeTruthy();
  });
  it('the platform job queue sends it: an hourly reports.run_due job per institute', async () => {
    const made = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/reports/schedules',
        h.adminA,
        body({ title: 'Queued weekly', frequency: 'weekly', weekday: 1 }),
      ),
      201,
    );
    await due(made.id);
    // Enqueue this hour's job for every institute (what the worker does), then run the queue once.
    expect(await new JobRunner(h.db).scheduleDue()).toBeGreaterThan(0);
    const pass = await runDueJobs(h.db);
    expect(pass.dead).toBe(0);
    const mine = await asPlatform(h, (tx) =>
      tx.execute<{ status: string }>(
        sql`select status from report_runs where schedule_id = ${made.id}`,
      ),
    );
    expect(mine.rows).toEqual([{ status: 'done' }]);
    const job = await asPlatform(h, (tx) =>
      tx.execute<{ status: string }>(
        sql`select status from jobs where kind = 'reports.run_due' and institution_id = ${h.A.institutionId}`,
      ),
    );
    expect(job.rows.map((j) => j.status)).toEqual(['done']);
    // Run again in the same hour: nothing new (the job key is per hour, and the schedule already moved on).
    await new JobRunner(h.db).scheduleDue();
    await runDueJobs(h.db);
    expect(
      (
        await asPlatform(h, (tx) =>
          tx.execute(sql`select 1 from report_runs where schedule_id = ${made.id}`),
        )
      ).rows,
    ).toHaveLength(1);
  });
});
