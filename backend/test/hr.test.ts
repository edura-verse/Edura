import 'reflect-metadata';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  employmentStatus,
  leaveDaysInPeriod,
  registerClearanceProvider,
  unpaidLeaveDays,
} from '../src/modules/hr/public.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { addCampus, addMember, PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';
import { startMockS3 } from './mock-s3.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let mock: Awaited<ReturnType<typeof startMockS3>>;
const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
const ORIGIN = { origin: 'http://localhost:3000' };

beforeAll(async () => {
  mock = await startMockS3('R2KEY');
  h = await harness({
    R2_ENDPOINT: mock.endpoint,
    R2_ACCESS_KEY_ID: 'R2KEY',
    R2_SECRET_ACCESS_KEY: 'R2SECRET',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
}, 240_000);
afterAll(async () => {
  await h?.close();
  await mock?.close();
});

/** 2027-03-01 is a Monday; the institute works Monday to Saturday. */
const day = (n: number, base = '2027-03-01') =>
  new Date(Date.parse(`${base}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const uuidv4 = () => crypto.randomUUID();
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(56),
]);
const upload = (url: string, cookie: string, body: Buffer) =>
  h.app.inject({
    method: 'POST',
    url: `/v1${url}`,
    headers: { cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
    payload: body,
  });
const TEACHER_PW = 'a brand new password';
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;

async function hrUser() {
  const m = await addMember(h.db, h.A, 'hr', [
    'people:read',
    'hr:read',
    'hr:manage',
    'leave:approve',
    'appraisals:manage',
    'letters:issue',
    'library:manage',
  ]);
  return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
}
async function approver() {
  const m = await addMember(h.db, h.A, 'approver', ['leave:approve']);
  return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
}
const applyBody = (typeId: string, from: string, to: string, extra: object = {}) => ({
  leaveTypeId: typeId,
  from,
  to,
  halfDay: false,
  idempotencyKey: uuidv4(),
  ...extra,
});
type Type = { id: string; key: string };
async function types(cookie = h.adminA) {
  await h.ok(h.call('POST', '/leave/types/standard', cookie, {}));
  const all = await h.ok<Type[]>(h.call('GET', '/leave/types', cookie));
  return Object.fromEntries(all.map((t) => [t.key, t.id])) as Record<string, string>;
}
const attendanceOf = (userId: string) =>
  h.db.withPlatform(P, (tx) =>
    tx.execute<{ on_date: string; status: string }>(
      sql`select on_date::text, status from staff_attendance where user_id = ${userId} order by on_date`,
    ),
  );

describe('leave', () => {
  it('standard types are added once; a teacher sees them; a student role cannot apply', async () => {
    const first = await h.ok<{ added: number }>(
      h.call('POST', '/leave/types/standard', h.adminA, {}),
    );
    expect(first.added).toBe(4);
    expect(
      (await h.ok<{ added: number }>(h.call('POST', '/leave/types/standard', h.adminA, {}))).added,
    ).toBe(0);
    const t = await h.teacher(h.adminA);
    const mine = await h.ok<{ id: string; key: string }[]>(
      h.call('GET', '/me/leave/types', t.cookie),
    );
    expect(mine.map((x) => x.key).sort()).toEqual(['annual', 'casual', 'sick', 'unpaid']);
    // a teacher cannot manage types
    expect((await h.call('POST', '/leave/types/standard', t.cookie, {})).statusCode).toBe(403);
    const kid = await h.student(h.adminA);
    const kidCookie = await h.signIn(
      { school: h.A.slug, username: kid.username },
      kid.tempPassword,
    );
    expect(
      (
        await h.call(
          'POST',
          '/me/leave/applications',
          kidCookie,
          applyBody(mine[0]?.id ?? uuidv4(), day(1), day(1)),
        )
      ).statusCode,
    ).toBe(403);
    expect((await h.call('GET', '/me/leave/types', kidCookie)).statusCode).toBe(403);
  });

  it('the Owner’s own leave is approved at once: nobody is above them to decide it', async () => {
    const ty = await types();
    const r = await h.ok<{ id: string; status: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        h.adminA,
        applyBody(ty.casual as string, day(245), day(245)),
      ),
      201,
    );
    expect(r.status).toBe('approved');
    const mine = await h.ok<{ id: string; status: string; decisionNote: string | null }[]>(
      h.call('GET', '/me/leave/applications', h.adminA),
    );
    expect(mine.find((x) => x.id === r.id)).toMatchObject({
      status: 'approved',
      decisionNote: 'Recorded by the Owner: no approval needed.',
    });
    // Give the day back, so later tests see the calendar and balances as they were.
    await h.ok(h.call('POST', `/leave/applications/${r.id}/cancel`, h.adminA, {}));
  });

  it('apply: working days only, balance, idempotency, overlap, half days, documents', async () => {
    const ty = await types();
    const t = await h.teacher(h.adminA);
    // Saturday to Monday: Sunday is a day off, so 2 working days.
    const body = applyBody(ty.casual as string, day(5), day(7));
    const a = await h.ok<{ id: string; status: string; repeated: boolean }>(
      h.call('POST', '/me/leave/applications', t.cookie, body),
      201,
    );
    expect(a).toMatchObject({ status: 'pending', repeated: false });
    // A double click with the same key returns the first application.
    const again = await h.ok<{ id: string; repeated: boolean }>(
      h.call('POST', '/me/leave/applications', t.cookie, body),
      201,
    );
    expect(again).toMatchObject({ id: a.id, repeated: true });
    const mine = await h.ok<{ days: number; status: string }[]>(
      h.call('GET', '/me/leave/applications', t.cookie),
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ days: 2, status: 'pending' });
    const bal = await h.ok<{ key: string; entitled: number; pending: number; available: number }[]>(
      h.call('GET', '/me/leave/balance?year=2027', t.cookie),
    );
    expect(bal.find((x) => x.key === 'casual')).toMatchObject({
      entitled: 10,
      pending: 2,
      available: 8,
    });
    // Overlap with the pending application is refused.
    const overlap = await h.call(
      'POST',
      '/me/leave/applications',
      t.cookie,
      applyBody(ty.sick as string, day(7), day(8)),
    );
    expect(overlap.statusCode).toBe(409);
    expect(code(overlap)).toBe('LEAVE_OVERLAP');
    // Half day: casual allows it, annual does not; a half day is one day.
    const half = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.casual as string, day(15), day(15), { halfDay: true }),
      ),
      201,
    );
    const halfRow = (
      await h.ok<{ id: string; days: number }[]>(h.call('GET', '/me/leave/applications', t.cookie))
    ).find((x) => x.id === half.id);
    expect(halfRow?.days).toBe(0.5);
    expect(
      (
        await h.call(
          'POST',
          '/me/leave/applications',
          t.cookie,
          applyBody(ty.annual as string, day(16), day(16), { halfDay: true }),
        )
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call(
          'POST',
          '/me/leave/applications',
          t.cookie,
          applyBody(ty.casual as string, day(20), day(21), { halfDay: true }),
        )
      ).statusCode,
    ).toBe(400);
    // Only whole calendar years; a Sunday-only range has no working days; backdating has a limit.
    expect(
      (
        await h.call(
          'POST',
          '/me/leave/applications',
          t.cookie,
          applyBody(ty.casual as string, '2027-12-30', '2028-01-02'),
        )
      ).statusCode,
    ).toBe(400);
    const sunday = await h.call(
      'POST',
      '/me/leave/applications',
      t.cookie,
      applyBody(ty.casual as string, day(6), day(6)),
    );
    // day(6) is Sunday 7 March 2027.
    expect(code(sunday)).toBe('LEAVE_NO_WORKING_DAYS');
    expect(
      (
        await h.call(
          'POST',
          '/me/leave/applications',
          t.cookie,
          applyBody(ty.casual as string, '2020-01-06', '2020-01-06'),
        )
      ).statusCode,
    ).toBe(400);
    // Sick leave longer than two days needs a document; with an uploaded one it goes through.
    const noDoc = await h.call(
      'POST',
      '/me/leave/applications',
      t.cookie,
      applyBody(ty.sick as string, day(22), day(24)),
    );
    expect(code(noDoc)).toBe('LEAVE_DOCUMENT_REQUIRED');
    const doc = await upload('/me/leave/documents?name=cert.png', t.cookie, PNG);
    expect(doc.statusCode, doc.body).toBe(201);
    const docId = (doc.json() as { id: string }).id;
    await h.ok(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.sick as string, day(22), day(24), { documentFileId: docId }),
      ),
      201,
    );
    // Someone else's file id is not a document of yours.
    const other = await h.teacher(h.adminA);
    expect(
      (
        await h.call(
          'POST',
          '/me/leave/applications',
          other.cookie,
          applyBody(ty.sick as string, day(22), day(24), { documentFileId: docId }),
        )
      ).statusCode,
    ).toBe(400);
    // A non-image upload is refused by what it is, not its name.
    expect(
      (await upload('/me/leave/documents?name=x.png', t.cookie, Buffer.from('<html></html>')))
        .statusCode,
    ).toBe(415);
  });

  it('two simultaneous applications cannot overspend the balance', async () => {
    const ty = await types();
    const t = await h.teacher(h.adminA);
    // Casual leave is 10 days a year: three applications of 5 working days fired together.
    const week = (n: number) => [day(n * 7 + 35), day(n * 7 + 39)] as const; // Mon..Fri of three weeks in April
    const results = await Promise.all(
      [0, 1, 2].map((n) =>
        h.call(
          'POST',
          '/me/leave/applications',
          t.cookie,
          applyBody(ty.casual as string, ...week(n)),
        ),
      ),
    );
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes, JSON.stringify(results.map((r) => r.body))).toEqual([201, 201, 409]);
    const refused = results.find((r) => r.statusCode === 409);
    expect(code(refused as { json(): unknown })).toBe('LEAVE_INSUFFICIENT_BALANCE');
    const bal = await h.ok<{ key: string; available: number }[]>(
      h.call('GET', '/me/leave/balance?year=2027', t.cookie),
    );
    expect(bal.find((x) => x.key === 'casual')?.available).toBe(0);
  });

  it('approval marks attendance as leave, spends the balance; cancelling returns it', async () => {
    const ty = await types();
    const t = await h.teacher(h.adminA);
    const ap = await approver();
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.casual as string, day(63), day(65)),
      ),
      201,
    );
    // A teacher cannot decide; the applicant's own request cannot be decided by them either.
    expect(
      (
        await h.call('POST', `/leave/applications/${app.id}/decide`, t.cookie, {
          decision: 'approve',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await h.ok<{ items: { id: string; name: string }[] }>(
          h.call('GET', '/leave/applications?status=pending', ap.cookie),
        )
      ).items.some((x) => x.id === app.id),
    ).toBe(true);
    const done = await h.ok<{ status: string }>(
      h.call('POST', `/leave/applications/${app.id}/decide`, ap.cookie, { decision: 'approve' }),
    );
    expect(done.status).toBe('approved');
    expect((await attendanceOf(t.userId)).rows).toEqual([
      { on_date: day(63), status: 'leave' },
      { on_date: day(64), status: 'leave' },
      { on_date: day(65), status: 'leave' },
    ]);
    const bal = await h.ok<{ key: string; taken: number; balance: number }[]>(
      h.call('GET', `/leave/balances/${t.userId}?year=2027`, ap.cookie),
    );
    expect(bal.find((x) => x.key === 'casual')).toMatchObject({ taken: 3, balance: 7 });
    // The read functions payroll uses agree (all three days are paid casual leave).
    const days = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      async (tx) => ({
        split: await leaveDaysInPeriod(tx, t.userId, day(60), day(70)),
        unpaid: await unpaidLeaveDays(tx, t.userId, day(60), day(70)),
      }),
    );
    expect(days.split).toEqual({ paid: 3, unpaid: 0, total: 3 });
    expect(days.unpaid).toBe(0);
    // Deciding twice is refused.
    expect(
      code(
        await h.call('POST', `/leave/applications/${app.id}/decide`, ap.cookie, {
          decision: 'approve',
        }),
      ),
    ).toBe('LEAVE_NOT_PENDING');
    // The teacher cancels before it starts: days back, attendance marks gone.
    const cancelled = await h.ok<{ status: string }>(
      h.call('POST', `/me/leave/applications/${app.id}/cancel`, t.cookie, {}),
    );
    expect(cancelled.status).toBe('cancelled');
    expect((await attendanceOf(t.userId)).rows).toHaveLength(0);
    const after = await h.ok<{ key: string; balance: number }[]>(
      h.call('GET', '/me/leave/balance?year=2027', t.cookie),
    );
    expect(after.find((x) => x.key === 'casual')?.balance).toBe(10);
    expect(
      code(await h.call('POST', `/me/leave/applications/${app.id}/cancel`, t.cookie, {})),
    ).toBe('LEAVE_NOT_PENDING');
    const dayRows = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) => leaveDaysInPeriod(tx, t.userId, day(60), day(70)),
    );
    expect(dayRows.total).toBe(0);
  });

  it('rejection needs a reason and frees the days; own leave cannot be approved by the applicant', async () => {
    const ty = await types();
    const t = await h.teacher(h.adminA);
    const ap = await approver();
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.casual as string, day(70), day(71)),
      ),
      201,
    );
    expect(
      (
        await h.call('POST', `/leave/applications/${app.id}/decide`, ap.cookie, {
          decision: 'reject',
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', `/leave/applications/${app.id}/decide`, ap.cookie, {
        decision: 'reject',
        note: 'exams that week',
      }),
    );
    const bal = await h.ok<{ key: string; available: number }[]>(
      h.call('GET', '/me/leave/balance?year=2027', t.cookie),
    );
    expect(bal.find((x) => x.key === 'casual')?.available).toBe(10);
    // They may apply again for the same days.
    await h.ok(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.casual as string, day(70), day(71)),
      ),
      201,
    );
    // An approver who applies for their own leave cannot approve it.
    const hr = await hrUser();
    const mine = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        hr.cookie,
        applyBody(ty.casual as string, day(77), day(77)),
      ),
      201,
    );
    expect(
      code(
        await h.call('POST', `/leave/applications/${mine.id}/decide`, hr.cookie, {
          decision: 'approve',
        }),
      ),
    ).toBe('LEAVE_OWN_REQUEST');
    await h.ok(
      h.call('POST', `/leave/applications/${mine.id}/decide`, ap.cookie, { decision: 'approve' }),
    );
  });

  it('unpaid leave counts as unpaid for payroll; started leave can only be cancelled by an approver', async () => {
    const ty = await types();
    const t = await h.teacher(h.adminA);
    const ap = await approver();
    // Yesterday-ish (a working day within the backdating limit).
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    let past = day(-1, today);
    while (new Date(`${past}T00:00:00Z`).getUTCDay() === 0) past = day(-1, past);
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.unpaid as string, past, past),
      ),
      201,
    );
    await h.ok(
      h.call('POST', `/leave/applications/${app.id}/decide`, ap.cookie, { decision: 'approve' }),
    );
    const split = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) => leaveDaysInPeriod(tx, t.userId, past, past),
    );
    expect(split).toEqual({ paid: 0, unpaid: 1, total: 1 });
    expect(
      code(await h.call('POST', `/me/leave/applications/${app.id}/cancel`, t.cookie, {})),
    ).toBe('LEAVE_CANNOT_CANCEL');
    await h.ok(h.call('POST', `/leave/applications/${app.id}/cancel`, ap.cookie, {}));
    // An unpaid type has no limit: no ledger rows were made for it.
    const rows = await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`select 1 from leave_ledger where application_id = ${app.id}`),
    );
    expect(rows.rows).toHaveLength(0);
  });

  it('a person present that day keeps their check-in; HR adjusts a balance with a row', async () => {
    const ty = await types();
    const t = await h.teacher(h.adminA);
    const hr = await hrUser();
    const date = day(84);
    await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`insert into staff_attendance (institution_id, campus_id, user_id, on_date, status, check_in, recorded_by)
        values (${h.A.institutionId}, ${h.A.campusId}, ${t.userId}, ${date}::date, 'present', now(), ${t.userId})`),
    );
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.casual as string, date, date),
      ),
      201,
    );
    await h.ok(
      h.call('POST', `/leave/applications/${app.id}/decide`, hr.cookie, { decision: 'approve' }),
    );
    expect((await attendanceOf(t.userId)).rows).toEqual([{ on_date: date, status: 'present' }]);
    // Adjustment: +2 days; below zero is refused.
    await h.ok(
      h.call('POST', '/leave/adjustments', hr.cookie, {
        userId: t.userId,
        leaveTypeId: ty.casual,
        year: 2027,
        days: 2,
        note: 'compensation for exam duty',
      }),
      204,
    );
    expect(
      (
        await h.call('POST', '/leave/adjustments', hr.cookie, {
          userId: t.userId,
          leaveTypeId: ty.casual,
          year: 2027,
          days: -50,
          note: 'too much',
        })
      ).statusCode,
    ).toBe(409);
    const bal = await h.ok<{ key: string; balance: number; adjusted: number }[]>(
      h.call('GET', `/leave/balances/${t.userId}?year=2027`, hr.cookie),
    );
    expect(bal.find((x) => x.key === 'casual')).toMatchObject({ adjusted: 2, balance: 11 });
    // Calendar and absence report answer.
    const cal = await h.ok<{ date: string }[]>(
      h.call('GET', `/leave/calendar?from=${day(80)}&to=${day(90)}`, hr.cookie),
    );
    expect(cal.some((x) => x.date === date)).toBe(true);
    const rep = await h.ok<{ userId: string; paidDays: number }[]>(
      h.call('GET', `/leave/report?from=${day(80)}&to=${day(90)}`, hr.cookie),
    );
    expect(rep.find((x) => x.userId === t.userId)?.paidDays).toBe(1);
    const all = await h.ok<{ userId: string }[]>(
      h.call('GET', '/leave/balances?year=2027', hr.cookie),
    );
    expect(all.some((x) => x.userId === t.userId)).toBe(true);
  });

  it('leave is on every plan; the rest of HR needs the Standard plan', async () => {
    const basic = await seedTenant(h.db, 'basic-hr', { plan: 'basic' });
    const owner = (await h.login({ email: basic.ownerEmail, password: PASSWORD })).cookie;
    await h.ok(h.call('POST', '/leave/types/standard', owner, {}));
    const dash = await h.call('GET', '/hr/dashboard', owner);
    expect(dash.statusCode).toBe(403);
    expect(code(dash)).toBe('PLAN_FEATURE_NOT_INCLUDED');
    expect((await h.call('GET', '/appraisals/cycles', owner)).statusCode).toBe(403);
    expect(
      (await h.call('GET', '/leave/calendar?from=2027-03-01&to=2027-03-31', owner)).statusCode,
    ).toBe(200);
    // Standard has HR.
    const std = await seedTenant(h.db, 'std-hr', { plan: 'standard' });
    const sOwner = (await h.login({ email: std.ownerEmail, password: PASSWORD })).cookie;
    expect((await h.call('GET', '/hr/dashboard', sOwner)).statusCode).toBe(200);
  });
});

describe('HR record', () => {
  it('a teacher cannot read HR records or documents of others; HR can; the person sees their own', async () => {
    const hr = await hrUser();
    const t1 = await h.teacher(h.adminA);
    const t2 = await h.teacher(h.adminA);
    expect((await h.call('GET', `/hr/staff/${t1.userId}`, t2.cookie)).statusCode).toBe(403);
    expect((await h.call('GET', '/hr/staff', t2.cookie)).statusCode).toBe(403);
    expect(
      (await h.call('PUT', `/hr/staff/${t1.userId}/employment`, t1.cookie, { status: 'probation' }))
        .statusCode,
    ).toBe(403);
    const up = await upload(
      `/hr/staff/${t1.userId}/documents?type=cnic&title=${encodeURIComponent('CNIC copy')}&name=cnic.png`,
      hr.cookie,
      PNG,
    );
    expect(up.statusCode, up.body).toBe(201);
    const docId = (up.json() as { id: string }).id;
    // Own document: yes; someone else's: not found; HR: yes.
    const own = await h.call('GET', `/me/hr/documents/${docId}/file`, t1.cookie);
    expect(own.statusCode).toBe(200);
    expect(Buffer.from(own.rawPayload).equals(PNG)).toBe(true);
    expect(own.headers['content-disposition']).toContain('attachment');
    expect((await h.call('GET', `/hr/documents/${docId}/file`, t2.cookie)).statusCode).toBe(404);
    expect((await h.call('GET', `/me/hr/documents/${docId}/file`, t2.cookie)).statusCode).toBe(404);
    expect((await h.call('GET', `/hr/documents/${docId}/file`, hr.cookie)).statusCode).toBe(200);
    expect((await h.call('GET', `/hr/documents/${docId}/file`, h.adminB)).statusCode).toBe(404);
    const me = await h.ok<{ documents: { id: string }[] }>(h.call('GET', '/me/hr', t1.cookie));
    expect(me.documents.map((d) => d.id)).toEqual([docId]);
    // Not an image or PDF: refused by content.
    expect(
      (
        await upload(
          `/hr/staff/${t1.userId}/documents?title=x`,
          hr.cookie,
          Buffer.from('MZ not a document'),
        )
      ).statusCode,
    ).toBe(415);
    expect(
      (await h.call('DELETE', `/hr/staff/${t1.userId}/documents/${docId}`, hr.cookie)).statusCode,
    ).toBe(204);
    expect((await h.call('GET', `/hr/documents/${docId}/file`, hr.cookie)).statusCode).toBe(404);
  });

  it('employment record: contract, designation history, manager rules, emergency contacts sealed', async () => {
    const hr = await hrUser();
    const a = await h.teacher(h.adminA);
    const b = await h.teacher(h.adminA);
    const saved = await h.ok<{
      employment: {
        status: string;
        contractType: string;
        reportingManager: { userId: string } | null;
      };
      designationHistory: unknown[];
    }>(
      h.call('PUT', `/hr/staff/${a.userId}/employment`, hr.cookie, {
        contractType: 'fixed_term',
        contractStart: '2026-01-01',
        contractEnd: '2027-06-30',
        probationEnd: '2026-06-30',
        status: 'probation',
        reportingManagerUserId: b.userId,
        designation: 'Physics teacher',
        department: 'Science',
      }),
    );
    expect(saved.employment).toMatchObject({ status: 'probation', contractType: 'fixed_term' });
    expect(saved.employment.reportingManager?.userId).toBe(b.userId);
    expect(saved.designationHistory).toHaveLength(1);
    // Same values again: no new history row.
    const again = await h.ok<{ designationHistory: unknown[] }>(
      h.call('PUT', `/hr/staff/${a.userId}/employment`, hr.cookie, {
        designation: 'Physics teacher',
      }),
    );
    expect(again.designationHistory).toHaveLength(1);
    const promoted = await h.ok<{
      designationHistory: { designation: string }[];
      designation: string;
    }>(
      h.call('PUT', `/hr/staff/${a.userId}/employment`, hr.cookie, {
        designation: 'Head of Science',
        effectiveFrom: '2027-01-01',
      }),
    );
    expect(promoted.designationHistory.map((x) => x.designation)).toContain('Head of Science');
    expect(promoted.designation).toBe('Head of Science');
    // Manager rules: not yourself, no loops, must be staff, dates in order.
    expect(
      (
        await h.call('PUT', `/hr/staff/${a.userId}/employment`, hr.cookie, {
          reportingManagerUserId: a.userId,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('PUT', `/hr/staff/${b.userId}/employment`, hr.cookie, {
          reportingManagerUserId: a.userId,
        })
      ).statusCode,
    ).toBe(400);
    const kid = await h.student(h.adminA);
    expect(
      (
        await h.call('PUT', `/hr/staff/${a.userId}/employment`, hr.cookie, {
          reportingManagerUserId: kid.userId,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('PUT', `/hr/staff/${a.userId}/employment`, hr.cookie, {
          contractEnd: '2025-01-01',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await h.call('PUT', `/hr/staff/${a.userId}/employment`, hr.cookie, { status: 'exited' }))
        .statusCode,
    ).toBe(400);
    // A student is not an HR subject.
    expect((await h.call('GET', `/hr/staff/${kid.userId}`, hr.cookie)).statusCode).toBe(404);
    // Emergency contacts: stored sealed, returned in the clear, at most five.
    const c = await h.ok<{ id: string }>(
      h.call('POST', `/hr/staff/${a.userId}/emergency-contacts`, hr.cookie, {
        name: 'Brother',
        relationship: 'Brother',
        phone: '0300 1234567',
      }),
      201,
    );
    const raw = await h.db.withPlatform(P, (tx) =>
      tx.execute<{ phone: string }>(
        sql`select phone from hr_emergency_contacts where id = ${c.id}`,
      ),
    );
    expect(raw.rows[0]?.phone.startsWith('v1.')).toBe(true);
    expect(raw.rows[0]?.phone).not.toContain('1234567');
    const prof = await h.ok<{ emergencyContacts: { phone: string }[] }>(
      h.call('GET', `/hr/staff/${a.userId}`, hr.cookie),
    );
    expect(prof.emergencyContacts[0]?.phone).toBe('+923001234567');
    for (let i = 0; i < 4; i++)
      await h.ok(
        h.call('POST', `/hr/staff/${a.userId}/emergency-contacts`, hr.cookie, {
          name: `Kin ${i}`,
          relationship: 'Cousin',
          phone: '0311 7654321',
        }),
        201,
      );
    expect(
      (
        await h.call('POST', `/hr/staff/${a.userId}/emergency-contacts`, hr.cookie, {
          name: 'Sixth',
          relationship: 'Cousin',
          phone: '0311 7654321',
        })
      ).statusCode,
    ).toBe(400);
    // The read function Stage 4 uses.
    const snap = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) => employmentStatus(tx, a.userId),
    );
    expect(snap).toMatchObject({
      recorded: true,
      status: 'probation',
      contractType: 'fixed_term',
      contractEnd: '2027-06-30',
    });
    // Directory, filter and dashboard.
    const dir = await h.ok<{
      items: { userId: string; status: string; manager: string | null }[];
      total: number;
    }>(h.call('GET', '/hr/staff?status=probation&pageSize=100', hr.cookie));
    expect(dir.items.some((x) => x.userId === a.userId && x.manager)).toBe(true);
    expect(dir.items.every((x) => x.status === 'probation')).toBe(true);
    const search = await h.ok<{ items: { userId: string }[] }>(
      h.call('GET', '/hr/staff?q=Head%20of%20Science', hr.cookie),
    );
    expect(search.items.map((x) => x.userId)).toContain(a.userId);
    const dash = await h.ok<{ counts: { probation: number; active: number } }>(
      h.call('GET', '/hr/dashboard', hr.cookie),
    );
    expect(dash.counts.probation).toBeGreaterThanOrEqual(1);
    expect(dash.counts.active).toBeGreaterThanOrEqual(1);
    // Another organization sees none of it.
    expect((await h.call('GET', `/hr/staff/${a.userId}`, h.adminB)).statusCode).toBe(404);
  });
});

describe('exit workflow', () => {
  it('clearance blocks the exit until cleared or waived; then the person cannot sign in', async () => {
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    // A library book out, and a provider from another stage that says "not yet".
    let assetsReturned = false;
    registerClearanceProvider({
      key: `assets_${Date.now().toString(36)}`,
      label: 'Assets returned',
      check: async () =>
        assetsReturned
          ? { ok: true, detail: 'none out' }
          : { ok: false, detail: '1 laptop not returned' },
    });
    const loan = await h.db.withPlatform(P, async (tx) => {
      const [b] = (
        await tx.execute<{ id: string }>(sql`
          insert into books (institution_id, campus_id, title, copies)
          values (${h.A.institutionId}, ${h.A.campusId}, 'Clearance Book', 2) returning id`)
      ).rows;
      const [l] = (
        await tx.execute<{ id: string }>(sql`
          insert into book_loans (institution_id, campus_id, book_id, borrower_user_id, issued_on, due_on, issued_by)
          values (${h.A.institutionId}, ${h.A.campusId}, ${b?.id}, ${t.userId}, ${today}::date, ${day(30, today)}::date, ${hr.userId})
          returning id`)
      ).rows;
      return { id: (l as { id: string }).id };
    });
    const started = await h.ok<{
      status: string;
      items: { key: string; status: string; detail: string | null }[];
    }>(
      h.call('POST', `/hr/staff/${t.userId}/exit`, hr.cookie, {
        kind: 'resignation',
        reason: 'moving abroad',
        lastWorkingDay: today,
      }),
      201,
    );
    expect(started.status).toBe('notice');
    const byKey = Object.fromEntries(started.items.map((i) => [i.key, i]));
    expect(byKey.library_books).toMatchObject({ status: 'pending' });
    expect(byKey.library_books?.detail).toContain('1 book');
    expect(byKey.children_fees?.status).toBe('cleared');
    expect(byKey.keys?.status).toBe('pending');
    const assetKey = started.items.find((i) => i.key.startsWith('assets_'))?.key as string;
    expect(assetKey).toBeTruthy();
    // Starting twice is refused.
    expect(
      code(
        await h.call('POST', `/hr/staff/${t.userId}/exit`, hr.cookie, {
          kind: 'resignation',
          lastWorkingDay: today,
        }),
      ),
    ).toBe('HR_EXIT_ALREADY_STARTED');
    // Not complete yet.
    const blocked = await h.call('POST', `/hr/staff/${t.userId}/exit/complete`, hr.cookie, {});
    expect(blocked.statusCode).toBe(409);
    expect(code(blocked)).toBe('HR_CLEARANCE_INCOMPLETE');
    // Return the book: a recheck clears it. An automatic item cannot just be ticked; waiving needs a reason.
    await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`update book_loans set returned_on = current_date where id = ${loan.id}`),
    );
    expect(
      (
        await h.call('POST', `/hr/staff/${t.userId}/exit/items/${assetKey}`, hr.cookie, {
          action: 'clear',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('POST', `/hr/staff/${t.userId}/exit/items/${assetKey}`, hr.cookie, {
          action: 'waive',
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', `/hr/staff/${t.userId}/exit/items/${assetKey}`, hr.cookie, {
        action: 'waive',
        note: 'laptop written off',
      }),
    );
    await h.ok(
      h.call('POST', `/hr/staff/${t.userId}/exit/items/keys`, hr.cookie, { action: 'clear' }),
    );
    assetsReturned = true;
    const again = await h.ok<{ items: { key: string; status: string }[] }>(
      h.call('POST', `/hr/staff/${t.userId}/exit/recheck`, hr.cookie, {}),
    );
    expect(again.items.find((i) => i.key === 'library_books')?.status).toBe('cleared');
    expect(again.items.find((i) => i.key === assetKey)?.status).toBe('waived');
    // The teacher can still sign in until the exit is completed.
    expect((await h.login({ email: t.email, password: TEACHER_PW })).res.statusCode).not.toBe(500);
    const done = await h.ok<{ status: string; finalSettlement: boolean; exitedOn: string }>(
      h.call('POST', `/hr/staff/${t.userId}/exit/complete`, hr.cookie, {}),
    );
    expect(done).toMatchObject({ status: 'exited', finalSettlement: true, exitedOn: today });
    // Exited: the old session is dead and a new sign-in is refused.
    expect((await h.call('GET', '/auth/me', t.cookie)).statusCode).toBe(401);
    const relog = await h.login({ email: t.email, password: TEACHER_PW });
    expect(relog.res.statusCode).toBe(401);
    expect(relog.cookie).toBe('');
    // The read function says so, and a plain "restore" cannot undo it.
    const snap = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) => employmentStatus(tx, t.userId),
    );
    expect(snap).toMatchObject({ status: 'exited', finalSettlement: true, exitedOn: today });
    const restore = await h.call('POST', `/people/staff/${t.userId}/restore`, h.adminA, {});
    expect(restore.statusCode).toBe(409);
    expect(code(restore)).toBe('HR_EXITED_USE_REHIRE');
    expect(
      (await h.call('PUT', `/hr/staff/${t.userId}/employment`, hr.cookie, { status: 'active' }))
        .statusCode,
    ).toBe(409);
    // Rehire brings the person back: sign-in works again, exit record cleared.
    expect((await h.call('POST', `/hr/staff/${t.userId}/rehire`, hr.cookie, {})).statusCode).toBe(
      204,
    );
    expect((await h.login({ email: t.email, password: TEACHER_PW })).res.statusCode).toBe(200);
    expect(code(await h.call('POST', `/hr/staff/${t.userId}/rehire`, hr.cookie, {}))).toBe(
      'HR_NOT_REHIREABLE',
    );
    const back = await h.ok<{ employment: { status: string; finalSettlement: boolean } }>(
      h.call('GET', `/hr/staff/${t.userId}`, hr.cookie),
    );
    expect(back.employment).toMatchObject({ status: 'active', finalSettlement: false });
  });

  it('the exit waits for the last working day; it can be cancelled; owners and oneself cannot be exited', async () => {
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    await h.ok(
      h.call('POST', `/hr/staff/${t.userId}/exit`, hr.cookie, {
        kind: 'termination',
        lastWorkingDay: '2099-01-01',
      }),
      201,
    );
    await h.ok(
      h.call('POST', `/hr/staff/${t.userId}/exit/items/keys`, hr.cookie, {
        action: 'waive',
        note: 'never issued',
      }),
    );
    // Waive any other pending item so only the date remains.
    const ex = await h.ok<{ items: { key: string; status: string }[] }>(
      h.call('GET', `/hr/staff/${t.userId}/exit`, hr.cookie),
    );
    for (const i of ex.items.filter((x) => x.status === 'pending'))
      await h.ok(
        h.call('POST', `/hr/staff/${t.userId}/exit/items/${i.key}`, hr.cookie, {
          action: 'waive',
          note: 'test',
        }),
      );
    const early = await h.call('POST', `/hr/staff/${t.userId}/exit/complete`, hr.cookie, {});
    expect(code(early)).toBe('HR_EXIT_NOT_DUE');
    expect(
      (await h.call('POST', `/hr/staff/${t.userId}/exit/cancel`, hr.cookie, {})).statusCode,
    ).toBe(204);
    const prof = await h.ok<{ employment: { status: string } }>(
      h.call('GET', `/hr/staff/${t.userId}`, hr.cookie),
    );
    expect(prof.employment.status).toBe('active');
    expect((await h.call('GET', `/hr/staff/${t.userId}/exit`, hr.cookie)).json()).toMatchObject({
      items: [],
    });
    // Never the Owner, never yourself.
    expect(
      (
        await h.call('POST', `/hr/staff/${h.A.ownerUserId}/exit`, hr.cookie, {
          kind: 'termination',
          lastWorkingDay: '2099-01-01',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await h.call('POST', `/hr/staff/${hr.userId}/exit`, hr.cookie, {
          kind: 'resignation',
          lastWorkingDay: '2099-01-01',
        })
      ).statusCode,
    ).toBe(403);
    // A teacher cannot start one.
    const other = await h.teacher(h.adminA);
    expect(
      (
        await h.call('POST', `/hr/staff/${t.userId}/exit`, other.cookie, {
          kind: 'resignation',
          lastWorkingDay: '2099-01-01',
        })
      ).statusCode,
    ).toBe(403);
  });
});

describe('appraisals', () => {
  it('weights must add up; a full cycle: self-assessment, review, weighted score, close locks it', async () => {
    const hr = await hrUser();
    const t1 = await h.teacher(h.adminA);
    const t2 = await h.teacher(h.adminA);
    const criteria = [
      { name: 'Teaching', weightPercent: 50 },
      { name: 'Punctuality', weightPercent: 30 },
      { name: 'Teamwork', weightPercent: 20 },
    ];
    const cycle = {
      name: 'Annual 2027',
      periodStart: '2027-01-01',
      periodEnd: '2027-12-31',
      criteria,
    };
    expect((await h.call('POST', '/appraisals/cycles', t1.cookie, cycle)).statusCode).toBe(403);
    expect(
      code(
        await h.call('POST', '/appraisals/cycles', hr.cookie, {
          ...cycle,
          criteria: [
            { name: 'A', weightPercent: 60 },
            { name: 'B', weightPercent: 30 },
          ],
        }),
      ),
    ).toBe('APPRAISAL_WEIGHTS');
    expect(
      (
        await h.call('POST', '/appraisals/cycles', hr.cookie, {
          ...cycle,
          criteria: [{ name: 'A', weightPercent: 33.333 }],
        })
      ).statusCode,
    ).toBe(400);
    const made = await h.ok<{ id: string }>(
      h.call('POST', '/appraisals/cycles', hr.cookie, cycle),
      201,
    );
    // Edit while draft, then open for two people with HR as default reviewer.
    await h.ok(h.call('PUT', `/appraisals/cycles/${made.id}`, hr.cookie, cycle), 204);
    const opened = await h.ok<{ people: number }>(
      h.call('POST', `/appraisals/cycles/${made.id}/open`, hr.cookie, {
        staffUserIds: [t1.userId, t2.userId],
        defaultReviewerUserId: hr.userId,
      }),
    );
    expect(opened.people).toBe(2);
    expect(code(await h.call('POST', `/appraisals/cycles/${made.id}/open`, hr.cookie, {}))).toBe(
      'APPRAISAL_CYCLE_STATE',
    );
    expect(code(await h.call('PUT', `/appraisals/cycles/${made.id}`, hr.cookie, cycle))).toBe(
      'APPRAISAL_CYCLE_STATE',
    );
    const detail = await h.ok<{
      criteria: { id: string; name: string }[];
      appraisals: { id: string; staffUserId: string }[];
    }>(h.call('GET', `/appraisals/cycles/${made.id}`, hr.cookie));
    const crit = Object.fromEntries(detail.criteria.map((c) => [c.name, c.id]));
    const ap1 = detail.appraisals.find((x) => x.staffUserId === t1.userId)?.id as string;
    // t1 sees their own; t2 cannot open t1's.
    const mine = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/me/appraisals', t1.cookie),
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: ap1, status: 'self_pending' });
    expect((await h.call('GET', `/me/appraisals/${ap1}`, t2.cookie)).statusCode).toBe(404);
    // An evidence link must be http(s); an incomplete form cannot be submitted.
    const rate = (c: string, rating: number, extra: object = {}) => ({
      criterionId: crit[c],
      rating,
      ...extra,
    });
    expect(
      (
        await h.call('PUT', `/me/appraisals/${ap1}/self`, t1.cookie, {
          ratings: [rate('Teaching', 5, { evidenceUrl: 'javascript:alert(1)' })],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('PUT', `/me/appraisals/${ap1}/self`, t1.cookie, {
          ratings: [rate('Teaching', 6)],
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('PUT', `/me/appraisals/${ap1}/self`, t1.cookie, {
        ratings: [
          rate('Teaching', 5, {
            comment: 'strong year',
            evidenceUrl: 'https://example.test/portfolio',
          }),
        ],
        comment: 'draft',
      }),
    );
    expect(
      code(
        await h.call('PUT', `/me/appraisals/${ap1}/self`, t1.cookie, { ratings: [], submit: true }),
      ),
    ).toBe('APPRAISAL_INCOMPLETE');
    await h.ok(
      h.call('PUT', `/me/appraisals/${ap1}/self`, t1.cookie, {
        ratings: [rate('Teaching', 5), rate('Punctuality', 4), rate('Teamwork', 5)],
        comment: 'all done',
        submit: true,
      }),
    );
    // The review has not started; the reviewer's side stays hidden from the person.
    expect(
      code(
        await h.call('PUT', `/me/appraisals/${ap1}/self`, t1.cookie, {
          ratings: [rate('Teaching', 1)],
        }),
      ),
    ).toBe('APPRAISAL_CYCLE_STATE');
    // Reviewer: not t2 (not assigned); HR (assigned) can.
    expect((await h.call('GET', `/appraisals/review/${ap1}`, t2.cookie)).statusCode).toBe(404);
    expect(
      (await h.call('PUT', `/appraisals/review/${ap1}`, t2.cookie, { ratings: [] })).statusCode,
    ).toBe(404);
    expect(
      code(
        await h.call('PUT', `/appraisals/review/${ap1}`, hr.cookie, {
          ratings: [rate('Teaching', 4)],
          complete: true,
        }),
      ),
    ).toBe('APPRAISAL_INCOMPLETE');
    await h.ok(
      h.call('PUT', `/appraisals/review/${ap1}`, hr.cookie, {
        ratings: [rate('Teaching', 4), rate('Punctuality', 3), rate('Teamwork', 5)],
      }),
    );
    const hidden = await h.ok<{ scoreBps: number | null; criteria: { reviewer: unknown }[] }>(
      h.call('GET', `/me/appraisals/${ap1}`, t1.cookie),
    );
    expect(hidden.scoreBps).toBeNull();
    expect(hidden.criteria.every((c) => c.reviewer === null)).toBe(true);
    const queue = await h.ok<{ id: string }[]>(h.call('GET', '/appraisals/review', hr.cookie));
    expect(queue.some((x) => x.id === ap1)).toBe(true);
    // Complete: weighted score 4x50% + 3x30% + 5x20% = 3.9 of 5 = 7 800 bps.
    const finished = await h.ok<{ status: string; scoreBps: number }>(
      h.call('PUT', `/appraisals/review/${ap1}`, hr.cookie, {
        ratings: [rate('Teaching', 4), rate('Punctuality', 3), rate('Teamwork', 5)],
        comment: 'good year',
        complete: true,
      }),
    );
    expect(finished).toMatchObject({ status: 'completed', scoreBps: 7800 });
    const visible = await h.ok<{
      scoreBps: number;
      reviewerComment: string;
      criteria: { reviewer: { rating: number } | null }[];
    }>(h.call('GET', `/me/appraisals/${ap1}`, t1.cookie));
    expect(visible.scoreBps).toBe(7800);
    expect(visible.reviewerComment).toBe('good year');
    expect(visible.criteria.every((c) => c.reviewer !== null)).toBe(true);
    // History for HR; a teacher cannot read someone else's.
    const hist = await h.ok<{ scoreBps: number }[]>(
      h.call('GET', `/hr/staff/${t1.userId}/appraisals`, hr.cookie),
    );
    expect(hist[0]?.scoreBps).toBe(7800);
    expect((await h.call('GET', `/hr/staff/${t1.userId}/appraisals`, t2.cookie)).statusCode).toBe(
      403,
    );
    // Reassigning a reviewer: never to oneself; closing locks everything.
    const ap2 = detail.appraisals.find((x) => x.staffUserId === t2.userId)?.id as string;
    expect(
      (await h.call('PUT', `/appraisals/${ap2}/reviewer`, hr.cookie, { reviewerUserId: t2.userId }))
        .statusCode,
    ).toBe(400);
    expect(
      (await h.call('POST', `/appraisals/cycles/${made.id}/close`, t1.cookie, {})).statusCode,
    ).toBe(403);
    expect(
      (await h.call('POST', `/appraisals/cycles/${made.id}/close`, hr.cookie, {})).statusCode,
    ).toBe(204);
    expect(
      code(
        await h.call('PUT', `/me/appraisals/${ap2}/self`, t2.cookie, {
          ratings: [rate('Teaching', 3)],
        }),
      ),
    ).toBe('APPRAISAL_LOCKED');
    expect(
      code(
        await h.call('PUT', `/appraisals/review/${ap1}`, hr.cookie, {
          ratings: [rate('Teaching', 1)],
        }),
      ),
    ).toBe('APPRAISAL_LOCKED');
    expect(
      code(
        await h.call('PUT', `/appraisals/${ap2}/reviewer`, hr.cookie, {
          reviewerUserId: hr.userId,
        }),
      ),
    ).toBe('APPRAISAL_LOCKED');
    const locked = await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`select 1 from appraisals where cycle_id = ${made.id} and locked_at is null`),
    );
    expect(locked.rows).toHaveLength(0);
    expect(code(await h.call('POST', `/appraisals/cycles/${made.id}/close`, hr.cookie, {}))).toBe(
      'APPRAISAL_CYCLE_STATE',
    );
    // Another organization cannot see the cycle.
    expect((await h.call('GET', `/appraisals/cycles/${made.id}`, h.adminB)).statusCode).toBe(404);
  });
});

describe('HR letters', () => {
  it('six new staff templates fill from the employment and leave records', async () => {
    const hr = await hrUser();
    const t = await h.teacher(h.adminA);
    const ty = await types();
    await h.ok(
      h.call('PUT', `/hr/staff/${t.userId}/employment`, hr.cookie, {
        contractType: 'permanent',
        contractStart: '2026-01-01',
        probationEnd: '2026-06-30',
        designation: 'Maths teacher',
        department: 'Mathematics',
      }),
    );
    const templates = await h.ok<{ key: string; audience: string; asks: string[] }[]>(
      h.call('GET', '/letters/templates', hr.cookie),
    );
    for (const k of [
      'appointment',
      'employment_verification',
      'promotion',
      'warning',
      'leave_approval',
      'contract_renewal',
    ])
      expect(templates.find((x) => x.key === k)).toMatchObject({ audience: 'staff' });
    expect(templates.find((x) => x.key === 'promotion')?.asks).toEqual(
      expect.arrayContaining(['new_designation', 'effective_date']),
    );
    const appt = await h.ok<{ body: string }>(
      h.call('POST', '/letters/preview', hr.cookie, {
        templateKey: 'appointment',
        userId: t.userId,
        inputs: {},
      }),
    );
    expect(appt.body).toContain('Maths teacher');
    expect(appt.body).toContain('Mathematics');
    expect(appt.body).toContain(
      'Permanent, from 1 January 2026, with probation until 30 June 2026',
    );
    expect(appt.body).not.toContain('{{');
    const promo = await h.ok<{ body: string }>(
      h.call('POST', '/letters/preview', hr.cookie, {
        templateKey: 'promotion',
        userId: t.userId,
        inputs: { new_designation: 'Head of Maths', effective_date: '2027-04-01' },
      }),
    );
    expect(promo.body).toContain(
      'from Maths teacher to Head of Maths with effect from 1 April 2027',
    );
    // Leave approval letter uses the latest approved leave.
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.casual as string, day(100), day(101)),
      ),
      201,
    );
    await h.ok(
      h.call('POST', `/leave/applications/${app.id}/decide`, hr.cookie, { decision: 'approve' }),
    );
    const lv = await h.ok<{ body: string }>(
      h.call('POST', '/letters/preview', hr.cookie, {
        templateKey: 'leave_approval',
        userId: t.userId,
        inputs: {},
      }),
    );
    expect(lv.body).toContain('Casual leave');
    expect(lv.body).toContain('(2 working days)');
    const issued = await h.ok<{ serial: string }>(
      h.call('POST', '/letters', hr.cookie, {
        templateKey: 'leave_approval',
        userId: t.userId,
        title: 'Leave Approval Letter',
        body: lv.body,
      }),
      201,
    );
    expect(issued.serial).toMatch(/^LTR-\d{4}-\d{4}$/);
    // The student templates still refuse a staff member, and the new ones refuse a student.
    const kid = await h.student(h.adminA);
    expect(
      (
        await h.call('POST', '/letters/preview', hr.cookie, {
          templateKey: 'warning',
          userId: kid.userId,
          inputs: {},
        })
      ).statusCode,
    ).toBe(400);
  });
});

// Last on purpose: a second campus puts every organization-wide user at organization level for the rest of the file.
describe('campus scope', () => {
  it('another organization cannot see or decide this leave; a South-scoped approver sees only South', async () => {
    const ty = await types();
    const t = await h.teacher(h.adminA);
    const app = await h.ok<{ id: string }>(
      h.call(
        'POST',
        '/me/leave/applications',
        t.cookie,
        applyBody(ty.casual as string, day(91), day(91)),
      ),
      201,
    );
    expect(
      (
        await h.call('POST', `/leave/applications/${app.id}/decide`, h.adminB, {
          decision: 'approve',
        })
      ).statusCode,
    ).toBe(404);
    const listB = await h.ok<{ items: { id: string }[] }>(
      h.call('GET', '/leave/applications', h.adminB),
    );
    expect(listB.items.some((x) => x.id === app.id)).toBe(false);
    // A second campus: its approver does not see Main's application and cannot decide it.
    const south = await addCampus(h.db, h.A, 'South Leave');
    const sa = await addMember(h.db, h.A, 'south-approver', ['leave:approve']);
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${south}::uuid where membership_id = ${sa.membershipId}::uuid`,
      ),
    );
    const cookie = (await h.login({ email: sa.email, password: PASSWORD })).cookie;
    const list = await h.ok<{ items: { id: string }[] }>(
      h.call('GET', '/leave/applications?pageSize=100', cookie),
    );
    expect(list.items.some((x) => x.id === app.id)).toBe(false);
    expect(
      (
        await h.call('POST', `/leave/applications/${app.id}/decide`, cookie, {
          decision: 'approve',
        })
      ).statusCode,
    ).toBe(404);
    // The Main approver still sees it.
    const main = await approver();
    const seen = await h.ok<{ items: { id: string }[] }>(
      h.call('GET', '/leave/applications?pageSize=100', main.cookie),
    );
    expect(seen.items.some((x) => x.id === app.id)).toBe(true);
  });
});
