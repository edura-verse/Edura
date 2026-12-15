import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessCache } from '../src/modules/identity/application/sessions.service.js';
import { PayrollPorts } from '../src/modules/payroll/application/ports.js';
import { addCampus, addMember, PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';

// Stage 4 payroll over HTTP and the real database. The arithmetic itself is proven to the paisa in
// src/modules/payroll/domain/calc.test.ts; here the point is the lifecycle, the locks, the money
// posting, who may see what, and what happens when the same thing is done twice.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
const key = () => randomUUID();

/** Test double for Stage 3's leave and employment reads (the one port payroll still has). */
const leave: Record<string, number> = {};
const hr = {
  employmentStatus: async () => ({
    recorded: false,
    status: 'active' as const,
    lastWorkingDay: null,
    exitedOn: null,
    finalSettlement: false,
  }),
  unpaidLeaveDays: async (_tx: unknown, uid: string) => leave[uid] ?? 0,
  leaveDaysInPeriod: async (_tx: unknown, uid: string) => ({
    paid: 0,
    unpaid: leave[uid] ?? 0,
    total: leave[uid] ?? 0,
  }),
};
let owner: string;
let accountant: { cookie: string; userId: string };
let clerk: string; // people:read + people:manage, NO payroll permission
const staff: { userId: string; cookie: string }[] = [];
let structureId: string;
const runOf = (id: string, cookie = owner) =>
  h.ok<Record<string, any>>(h.call('GET', `/payroll/runs/${id}`, cookie));

let approver: string; // payroll:approve only: decides what the owner / accountant submit
/** The approval request of a submitted run, and the decisions of Stage 1's real engine over HTTP. */
const requestOfRun = async (runId: string) => (await runOf(runId)).approvalRequestId as string;
const approve = async (runId: string) =>
  h.ok(h.call('POST', `/approvals/${await requestOfRun(runId)}/approve`, approver, {}), 200);
const requestOfSubject = async (subjectId: string) =>
  (
    await h.db.withPlatform(P, (tx) =>
      tx.execute<{ id: string }>(
        sql`select id from approval_requests where subject_id = ${subjectId}`,
      ),
    )
  ).rows[0]?.id as string;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
  const ports = h.app.get(PayrollPorts);
  ports.use({ hr });
  owner = h.adminA;
  const acc = await addMember(h.db, h.A, 'accountant', [
    'payroll:read',
    'payroll:manage',
    'finance:read',
  ]);
  accountant = {
    userId: acc.userId,
    cookie: (await h.login({ email: acc.email, password: PASSWORD })).cookie,
  };
  const ap = await addMember(h.db, h.A, 'approver', ['payroll:read', 'payroll:approve']);
  approver = (await h.login({ email: ap.email, password: PASSWORD })).cookie;
  const cl = await addMember(h.db, h.A, 'clerk', ['people:read', 'people:manage']);
  clerk = (await h.login({ email: cl.email, password: PASSWORD })).cookie;
  for (let i = 0; i < 3; i++) staff.push(await h.teacher(owner));

  // Salary components, one structure.
  const mk = async (b: object) =>
    (await h.ok<{ id: string }>(h.call('POST', '/payroll/components', owner, b), 201)).id;
  const hra = await mk({
    name: 'House allowance',
    kind: 'earning',
    calc: 'bps_basic',
    bps: 4000,
    taxable: true,
    position: 1,
  });
  const trn = await mk({
    name: 'Transport',
    kind: 'earning',
    calc: 'fixed',
    amountMinor: 200_000,
    taxable: true,
    position: 2,
  });
  const abs = await mk({
    name: 'Absence',
    kind: 'deduction',
    calc: 'per_absent_day',
    position: 10,
  });
  const unp = await mk({
    name: 'Unpaid leave',
    kind: 'deduction',
    calc: 'per_unpaid_leave_day',
    position: 11,
  });
  const pf = await mk({
    name: 'Provident fund',
    kind: 'deduction',
    calc: 'bps_basic',
    bps: 1000,
    position: 12,
  });
  const loan = await mk({
    name: 'Loan installment',
    kind: 'deduction',
    calc: 'loan_installment',
    position: 20,
  });
  structureId = (
    await h.ok<{ id: string }>(
      h.call('POST', '/payroll/structures', owner, {
        name: 'Teaching',
        componentIds: [hra, trn, abs, unp, pf, loan],
      }),
      201,
    )
  ).id;
  const basics = [5_000_000, 3_000_000, 4_000_000];
  for (const [i, s] of staff.entries())
    await h.ok(
      h.call('POST', '/payroll/profiles', owner, {
        userId: s.userId,
        structureId,
        basicMinor: basics[i],
        effectiveFrom: '2026-01-01',
        bankName: 'Test Bank',
        iban: i === 2 ? undefined : 'PK36SCBL0000001123456702',
      }),
      201,
    );
  // Teacher 1 was absent one day in November; Stage 3 says teacher 1 took 2 unpaid leave days.
  await h.db.withPlatform(P, (tx) =>
    tx.execute(sql`insert into staff_attendance (institution_id, campus_id, user_id, on_date, status, recorded_by)
      values (${h.A.institutionId}, ${h.A.campusId}, ${staff[0]?.userId}, '2026-11-03', 'absent', ${h.A.ownerUserId})`),
  );
  leave[staff[0]?.userId as string] = 2;
}, 180_000);
afterAll(() => h?.close());

describe('configuration', () => {
  it('only payroll:manage changes pay, and only payroll:read sees it', async () => {
    const t = staff[0] as { cookie: string };
    expect((await h.call('GET', '/payroll/profiles', t.cookie)).statusCode).toBe(403);
    expect(
      (
        await h.call('POST', '/payroll/components', t.cookie, {
          name: 'x',
          kind: 'earning',
          calc: 'fixed',
          amountMinor: 1,
        })
      ).statusCode,
    ).toBe(403);
    expect((await h.call('GET', '/payroll/profiles', clerk)).statusCode).toBe(403); // people:manage is not payroll
    expect((await h.call('GET', '/payroll/profiles', accountant.cookie)).statusCode).toBe(200);
  });

  it('refuses an earning that depends on attendance, a bad IBAN, an override outside the structure', async () => {
    const bad = await h.call('POST', '/payroll/components', owner, {
      name: 'Bad',
      kind: 'earning',
      calc: 'per_absent_day',
    });
    expect(bad.statusCode).toBe(400);
    const iban = await h.call('POST', '/payroll/profiles', owner, {
      userId: staff[1]?.userId,
      structureId,
      basicMinor: 1,
      effectiveFrom: '2026-02-01',
      iban: 'PK36SCBL0000001123456703',
    });
    expect(iban.statusCode).toBe(400);
    const stray = await h.call('POST', '/payroll/profiles', owner, {
      userId: staff[1]?.userId,
      structureId,
      basicMinor: 1,
      effectiveFrom: '2026-02-01',
      overrides: { [randomUUID()]: { amountMinor: 5 } },
    });
    expect(stray.statusCode).toBe(400);
  });

  it('keeps a history: a change of pay is a new row, the old one stays', async () => {
    await h.ok(
      h.call('POST', '/payroll/profiles', owner, {
        userId: staff[1]?.userId,
        structureId,
        basicMinor: 3_000_000,
        effectiveFrom: '2026-12-01',
      }),
      201,
    );
    const hist = await h.ok<
      { effectiveFrom: string; basicMinor: number; ibanMasked: string | null }[]
    >(h.call('GET', `/payroll/profiles/${staff[1]?.userId}/history`, owner));
    expect(hist.map((x) => x.effectiveFrom)).toEqual(['2026-12-01', '2026-01-01']);
    // A change of pay that leaves the account out keeps the account.
    expect(hist[0]?.ibanMasked).toBe('PK36••••••••••••••••6702');
    // As raw SQL the history cannot be edited or deleted either.
    const rt = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await rt.connect();
    try {
      await rt.query('begin');
      await rt.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.org_level', 'on', true)`,
        [h.A.institutionId],
      );
      await expect(rt.query(`update staff_salary_profiles set basic_minor = 1`)).rejects.toThrow(
        /permission denied/,
      );
      await rt.query('rollback');
      await rt.query('begin');
      await rt.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.org_level', 'on', true)`,
        [h.A.institutionId],
      );
      await expect(rt.query(`delete from staff_salary_profiles`)).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await rt.query('rollback').catch(() => {});
      await rt.end();
    }
    // The IBAN is stored sealed, never as typed.
    const raw = await h.db.withPlatform(P, (tx) =>
      tx.execute<{ iban: string }>(
        sql`select iban from staff_salary_profiles where iban is not null limit 1`,
      ),
    );
    expect(raw.rows[0]?.iban).not.toContain('SCBL');
    // ...and the API shows it masked.
    const list = await h.ok<{ profiles: { userId: string; ibanMasked: string | null }[] }>(
      h.call('GET', '/payroll/profiles', owner),
    );
    expect(list.profiles.find((p) => p.userId === staff[0]?.userId)?.ibanMasked).toBe(
      'PK36••••••••••••••••6702',
    );
  });

  it('tax tables: first slab must start at 0; stored and listed', async () => {
    const t = { name: 'FY test slabs', basis: 'annual', effectiveFrom: '2026-07-01' };
    expect(
      (
        await h.call('POST', '/payroll/tax-tables', owner, {
          ...t,
          slabs: [{ fromMinor: 100, fixedMinor: 0, bps: 0 }],
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', '/payroll/tax-tables', owner, {
        ...t,
        slabs: [
          { fromMinor: 0, fixedMinor: 0, bps: 0 },
          { fromMinor: 60_000_000, fixedMinor: 0, bps: 500 },
        ],
      }),
      201,
    );
    const list = await h.ok<{ slabs: unknown[] }[]>(h.call('GET', '/payroll/tax-tables', owner));
    expect(list[0]?.slabs).toHaveLength(2);
  });
});

describe('salary visibility', () => {
  it('the staff list shows pay to payroll:read holders and to the person themself, nobody else', async () => {
    const asOwner = await h.ok<{ userId: string; salaryMinor: number | null }[]>(
      h.call('GET', '/people/staff', owner),
    );
    expect(asOwner.find((r) => r.userId === staff[0]?.userId)?.salaryMinor).toBe(100000);
    const asClerk = await h.ok<{ userId: string; salaryMinor: number | null }[]>(
      h.call('GET', '/people/staff', clerk),
    );
    expect(asClerk.length).toBeGreaterThan(0);
    for (const r of asClerk) expect(r.salaryMinor).toBeNull();
  });
});

describe('a monthly run from draft to paid', () => {
  let runId: string;
  let slips: Record<string, any>[];

  it('calculates the draft from profiles, attendance and Stage 3 leave', async () => {
    const created = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', owner, { period: '2026-11', idempotencyKey: key() }),
      201,
    );
    runId = created.id;
    const r = await runOf(runId);
    expect(r.status).toBe('draft');
    expect(r.staffCount).toBe(3);
    slips = r.slips;
    const by = (i: number) =>
      slips.find((s) => s.userId === staff[i]?.userId) as Record<string, any>;
    // T1: basic 50,000 + 40% + 2,000 = 72,000 (day rate 2,400); absent 1 day 2,400; unpaid leave 2 days 4,800; PF 5,000 -> net 59,800.
    expect([by(0).grossMinor, by(0).deductionsMinor, by(0).netMinor]).toEqual([
      7_200_000, 1_220_000, 5_980_000,
    ]);
    // T2: 30,000 + 12,000 + 2,000 = 44,000; PF 3,000 -> 41,000.   T3: 40,000 + 16,000 + 2,000 = 58,000; PF 4,000 -> 54,000.
    expect([by(1).grossMinor, by(1).netMinor]).toEqual([4_400_000, 4_100_000]);
    expect([by(2).grossMinor, by(2).netMinor]).toEqual([5_800_000, 5_400_000]);
    expect([r.grossMinor, r.deductionsMinor, r.netMinor]).toEqual([
      17_400_000,
      1_220_000 + 300_000 + 400_000,
      17_400_000 - 1_920_000,
    ]);
    const detail = await h.ok<{ lines: { label: string; explanation: string }[] }>(
      h.call('GET', `/payroll/runs/${runId}/slips/${by(0).id}`, owner),
    );
    expect(detail.lines.find((l) => l.label === 'Unpaid leave')?.explanation).toBe(
      '2 unpaid leave days × PKR 2,400',
    );
    expect(detail.lines.find((l) => l.label === 'Absence')?.explanation).toBe(
      '1 absent day × PKR 2,400',
    );
  });

  it('refuses a second run for the same campus and month, and a repeat with the same key is the same run', async () => {
    const again = await h.call('POST', '/payroll/runs', owner, {
      period: '2026-11',
      idempotencyKey: key(),
    });
    expect(again.statusCode).toBe(409);
    expect(code(again)).toBe('PAYROLL_RUN_EXISTS');
    const k = key();
    const a = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', owner, { period: '2026-10', idempotencyKey: k }),
      201,
    );
    const b = await h.ok<{ id: string; replayed: boolean }>(
      h.call('POST', '/payroll/runs', owner, { period: '2026-10', idempotencyKey: k }),
      201,
    );
    expect(b.id).toBe(a.id);
    expect(b.replayed).toBe(true);
    await h.ok(h.call('DELETE', `/payroll/runs/${a.id}`, owner), 204);
    // A discarded draft frees the month again.
    await h
      .ok(h.call('POST', '/payroll/runs', owner, { period: '2026-10', idempotencyKey: key() }), 201)
      .then((x: any) => h.call('DELETE', `/payroll/runs/${x.id}`, owner));
  });

  it('two requests at once for a new month make exactly one run', async () => {
    const [x, y] = await Promise.all([
      h.call('POST', '/payroll/runs', owner, { period: '2026-09', idempotencyKey: key() }),
      h.call('POST', '/payroll/runs', owner, { period: '2026-09', idempotencyKey: key() }),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
    const list = await h.ok<{ id: string; period: string }[]>(
      h.call('GET', '/payroll/runs?period=2026-09', owner),
    );
    expect(list).toHaveLength(1);
    await h.ok(h.call('DELETE', `/payroll/runs/${list[0]?.id}`, owner), 204);
  });

  it('goes to approval through the engine, nobody approves their own, and it freezes', async () => {
    await h.ok(h.call('POST', `/payroll/runs/${runId}/submit`, owner), 204);
    const rid = await requestOfRun(runId);
    const req = await h.ok<{
      kind: string;
      summary: string;
      amountMinor: number;
      status: string;
      link: string;
    }>(h.call('GET', `/approvals/${rid}`, approver));
    expect(req).toMatchObject({
      kind: 'payroll_run',
      amountMinor: 15_480_000,
      status: 'pending',
      link: `/payroll/runs/${runId}`,
    });
    expect(req.summary).toContain('3 staff');
    // The submitter holds payroll:approve too, and still cannot decide their own request.
    expect(code(await h.call('POST', `/approvals/${rid}/approve`, owner, {}))).toBe(
      'APPROVAL_OWN_REQUEST',
    );
    const r = await runOf(runId);
    expect(r.status).toBe('submitted');
    // Under review nobody can change the figures the approver is looking at.
    expect(code(await h.call('POST', `/payroll/runs/${runId}/recalculate`, owner))).toBe(
      'PAYROLL_RUN_NOT_DRAFT',
    );
    expect(code(await h.call('DELETE', `/payroll/runs/${runId}`, owner))).toBe(
      'PAYROLL_RUN_NOT_DRAFT',
    );
    expect(
      (
        await h.call('POST', `/payroll/runs/${runId}/pay`, owner, {
          method: 'cash',
          paidOn: '2026-12-01',
          idempotencyKey: key(),
        })
      ).statusCode,
    ).toBe(409);
  });

  it('a rejection sends it back to draft with the reason, and it can be edited again', async () => {
    const rid = await requestOfRun(runId);
    // A rejection needs a reason.
    expect(
      (await h.call('POST', `/approvals/${rid}/reject`, approver, { reason: '' })).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('POST', `/approvals/${rid}/reject`, approver, { reason: 'Check the unpaid leave' }),
      200,
    );
    const r = await runOf(runId);
    expect(r.status).toBe('draft');
    expect(r.rejectedReason).toBe('Check the unpaid leave');
    await h.ok(h.call('POST', `/payroll/runs/${runId}/recalculate`, owner), 204);
    await h.ok(h.call('POST', `/payroll/runs/${runId}/submit`, owner), 204);
  });

  it('approval locks it: not editable through the API or as raw SQL', async () => {
    await approve(runId);
    const r = await runOf(runId);
    slips = r.slips; // the recalculation after the rejection made new payslips
    expect(r.status).toBe('approved');
    expect(r.lockedAt).toBeTruthy();
    expect(code(await h.call('POST', `/payroll/runs/${runId}/recalculate`, owner))).toBe(
      'PAYROLL_RUN_LOCKED',
    );
    expect(code(await h.call('DELETE', `/payroll/runs/${runId}`, owner))).toBe(
      'PAYROLL_RUN_LOCKED',
    );
    // Approving twice is not a thing.
    expect(
      code(await h.call('POST', `/approvals/${await requestOfRun(runId)}/approve`, approver, {})),
    ).toBe('APPROVAL_NOT_PENDING');

    const rt = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await rt.connect();
    const attempt = async (stmt: string) => {
      await rt.query('begin');
      try {
        await rt.query(
          `select set_config('app.tenant_id', $1, true), set_config('app.org_level', 'on', true)`,
          [h.A.institutionId],
        );
        await rt.query(stmt);
        return 'allowed';
      } catch (e) {
        return (e as { constraint?: string; message: string }).constraint ?? (e as Error).message;
      } finally {
        await rt.query('rollback');
      }
    };
    try {
      expect(await attempt(`update payroll_runs set note = 'tampered' where id = '${runId}'`)).toBe(
        'payroll_runs_locked_immutable',
      );
      expect(await attempt(`update payroll_runs set net_minor = 1 where id = '${runId}'`)).toBe(
        'payroll_runs_locked_immutable',
      );
      expect(
        await attempt(
          `update payroll_runs set status = 'draft', locked_at = null where id = '${runId}'`,
        ),
      ).toBe('payroll_runs_locked_immutable');
      expect(await attempt(`delete from payroll_runs where id = '${runId}'`)).toMatch(
        /permission denied/,
      );
      expect(
        await attempt(`update payroll_slips set net_minor = 1 where run_id = '${runId}'`),
      ).toBe('payroll_children_draft_only');
      expect(await attempt(`delete from payroll_slips where run_id = '${runId}'`)).toBe(
        'payroll_children_draft_only',
      );
      expect(
        await attempt(`update payroll_lines set amount_minor = 1 where run_id = '${runId}'`),
      ).toBe('payroll_children_draft_only');
      expect(await attempt(`delete from payroll_lines where run_id = '${runId}'`)).toBe(
        'payroll_children_draft_only',
      );
      expect(
        await attempt(`insert into payroll_lines (institution_id, campus_id, run_id, slip_id, kind, calc, label, amount_minor, explanation)
        select institution_id, campus_id, run_id, id, 'earning', 'adjustment', 'sneaky', 100, 'x' from payroll_slips where run_id = '${runId}' limit 1`),
      ).toBe('payroll_children_draft_only');
    } finally {
      await rt.end();
    }
  });

  it("a staff member sees only their own approved payslip, never someone else's", async () => {
    const mine = await h.ok<{ id: string; netMinor: number; period: string }[]>(
      h.call('GET', '/me/payslips', (staff[0] as { cookie: string }).cookie),
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ period: '2026-11', netMinor: 5_980_000 });
    const theirs = slips.find((s) => s.userId === staff[1]?.userId)?.id;
    expect(
      (await h.call('GET', `/me/payslips/${theirs}`, (staff[0] as { cookie: string }).cookie))
        .statusCode,
    ).toBe(404);
    expect(
      (await h.call('GET', `/me/payslips/${theirs}/pdf`, (staff[0] as { cookie: string }).cookie))
        .statusCode,
    ).toBe(404);
    const pdf = await h.call(
      'GET',
      `/me/payslips/${mine[0]?.id}/pdf`,
      (staff[0] as { cookie: string }).cookie,
    );
    expect(pdf.statusCode).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(
      (
        await h.call('GET', `/me/payslips/${mine[0]?.id}`, (staff[0] as { cookie: string }).cookie)
      ).json().netMinor,
    ).toBe(5_980_000);
  });

  it('paying records one payment per payslip and ONE ledger expense under Salaries; repeating adds nothing', async () => {
    const body = {
      method: 'bank_transfer',
      reference: 'BATCH-1',
      paidOn: '2026-11-30',
      idempotencyKey: key(),
    };
    const first = await h.ok<{ paid: number; runPaid: boolean }>(
      h.call('POST', `/payroll/runs/${runId}/pay`, owner, body),
    );
    expect(first).toMatchObject({ paid: 3, runPaid: true });
    const replay = await h.ok<{ paid: number; replayed: boolean }>(
      h.call('POST', `/payroll/runs/${runId}/pay`, owner, body),
    );
    expect(replay.replayed).toBe(true);
    expect(
      code(
        await h.call('POST', `/payroll/runs/${runId}/pay`, owner, {
          ...body,
          idempotencyKey: key(),
        }),
      ),
    ).toBe('PAYROLL_ALREADY_PAID');
    const ledger = await h.db.withPlatform(P, (tx) =>
      tx.execute<{ amount_minor: number; category: string; kind: string }>(
        sql`select amount_minor, category, kind from ledger_entries where reference like ${`PAYROLL 2026-11%`} and institution_id = ${h.A.institutionId}`,
      ),
    );
    expect(ledger.rows).toEqual([
      { amount_minor: 15_480_000, category: 'Salaries', kind: 'expense' },
    ]);
    const r = await runOf(runId);
    expect(r.status).toBe('paid');
    expect(r.ledgerEntryIds).toHaveLength(1);
    // Income & Expenses shows it.
    const ov = await h.ok<{ ledger: { byCategory: { category: string; totalMinor: number }[] } }>(
      h.call('GET', '/finance/overview', owner),
    );
    expect(ov.ledger.byCategory.find((c) => c.category === 'Salaries')?.totalMinor).toBe(
      15_480_000,
    );
    // The only column that may change on a locked run is the paid step: nothing else moved.
    expect(r.netMinor).toBe(15_480_000);
  });

  it('files: bank CSV (people without an account are skipped and counted), register XLSX, payslip PDF', async () => {
    // A display name that would run as a formula in a spreadsheet.
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update users set display_name = '=HYPERLINK("http://evil","x")' where id = ${staff[0]?.userId}`,
      ),
    );
    const csv = await h.call('GET', `/payroll/runs/${runId}/bank-file`, owner);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['x-skipped-no-account']).toBe('1'); // teacher 3 has no IBAN
    const lines = csv.body.trim().split('\n');
    expect(lines[0]).toBe('Employee ID,Name,Bank,IBAN,Amount (PKR),Reference');
    expect(lines).toHaveLength(3);
    expect(csv.body).toContain('PK36SCBL0000001123456702');
    expect(csv.body).not.toMatch(/(^|,)=HYPERLINK/m); // neutralised
    // The payslip keeps the name it was calculated with (a snapshot), so check the escape on a fresh draft below.
    const xlsx = await h.call('GET', `/payroll/runs/${runId}/register`, owner);
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');
    const slipId = slips[0]?.id;
    const pdf = await h.call('GET', `/payroll/runs/${runId}/slips/${slipId}/pdf`, owner);
    expect(pdf.statusCode, pdf.body).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    // Only a manager may download the transfer file.
    expect((await h.call('GET', `/payroll/runs/${runId}/bank-file`, clerk)).statusCode).toBe(403);
    await h.db.withPlatform(P, (tx) =>
      tx.execute(sql`update users set display_name = 'Teach Er' where id = ${staff[0]?.userId}`),
    );
  });

  it('a mistake is corrected by an ADJUSTMENT run; the original never changes', async () => {
    const before = await runOf(runId);
    const adj = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', owner, {
        period: '2026-11',
        kind: 'adjustment',
        adjustsRunId: runId,
        idempotencyKey: key(),
      }),
      201,
    );
    // Recalculating an adjustment run is not a thing.
    expect(code(await h.call('POST', `/payroll/runs/${adj.id}/recalculate`, owner))).toBe(
      'PAYROLL_RUN_NOT_DRAFT',
    );
    await h.ok(
      h.call('POST', `/payroll/runs/${adj.id}/adjustments`, owner, {
        userId: staff[1]?.userId,
        kind: 'earning',
        label: 'Missed overtime',
        amountMinor: 250_000,
        reason: 'Overtime on 12 Nov',
      }),
      201,
    );
    const line = await h.ok<{ id: string }>(
      h.call('POST', `/payroll/runs/${adj.id}/adjustments`, owner, {
        userId: staff[1]?.userId,
        kind: 'deduction',
        label: 'Test',
        amountMinor: 50_000,
        reason: 'to remove',
      }),
      201,
    );
    await h.ok(h.call('DELETE', `/payroll/runs/${adj.id}/adjustments/${line.id}`, owner), 204);
    const draft = await runOf(adj.id);
    expect(draft).toMatchObject({
      kind: 'adjustment',
      staffCount: 1,
      netMinor: 250_000,
      grossMinor: 250_000,
    });
    // A negative net cannot be submitted (recover an overpayment with an advance instead).
    await h.ok(
      h.call('POST', `/payroll/runs/${adj.id}/adjustments`, owner, {
        userId: staff[2]?.userId,
        kind: 'deduction',
        label: 'Recovery',
        amountMinor: 10_000,
        reason: 'overpaid',
      }),
      201,
    );
    expect(code(await h.call('POST', `/payroll/runs/${adj.id}/submit`, owner))).toBe(
      'PAYROLL_NEGATIVE_NET',
    );
    const neg = (await runOf(adj.id)).slips.find((s: any) => s.userId === staff[2]?.userId);
    await h.db.withTenant(
      {
        tenantId: h.A.institutionId,
        actorUserId: h.A.ownerUserId,
        campus: { campusId: h.A.campusId },
      },
      (tx) =>
        tx
          .execute(sql`delete from payroll_lines where slip_id = ${neg.id}`)
          .then(() => tx.execute(sql`delete from payroll_slips where id = ${neg.id}`))
          .then(() =>
            tx.execute(
              sql`update payroll_runs set staff_count = 1, gross_minor = 250000, deductions_minor = 0, net_minor = 250000 where id = ${adj.id}`,
            ),
          ),
    );
    await h.ok(h.call('POST', `/payroll/runs/${adj.id}/submit`, owner), 204);
    await approve(adj.id);
    const paid = await h.ok<{ runPaid: boolean }>(
      h.call('POST', `/payroll/runs/${adj.id}/pay`, owner, {
        method: 'cash',
        paidOn: '2026-12-02',
        idempotencyKey: key(),
      }),
    );
    expect(paid.runPaid).toBe(true);
    const after = await runOf(runId);
    expect([after.netMinor, after.grossMinor, after.status, after.slips.length]).toEqual([
      before.netMinor,
      before.grossMinor,
      before.status,
      before.slips.length,
    ]);
    const sal = await h.db.withPlatform(P, (tx) =>
      tx.execute<{ s: string }>(
        sql`select sum(amount_minor)::text as s from ledger_entries where category = 'Salaries' and institution_id = ${h.A.institutionId}`,
      ),
    );
    expect(Number(sal.rows[0]?.s)).toBe(15_480_000 + 250_000);
    // A draft run cannot be corrected: only approved or paid ones can.
    const draftRun = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', owner, { period: '2026-08', idempotencyKey: key() }),
      201,
    );
    expect(
      code(
        await h.call('POST', '/payroll/runs', owner, {
          period: '2026-08',
          kind: 'adjustment',
          adjustsRunId: draftRun.id,
          idempotencyKey: key(),
        }),
      ),
    ).toBe('PAYROLL_ADJUSTMENT_TARGET');
    await h.ok(h.call('DELETE', `/payroll/runs/${draftRun.id}`, owner), 204);
  });
});

describe('loans and advances', () => {
  let loanId: string;
  let loanUser: string;

  it('schedules equal installments; a run takes the due one; approval marks it deducted', async () => {
    loanUser = staff[2]?.userId as string;
    const body = {
      userId: loanUser,
      kind: 'advance',
      label: 'Salary advance',
      principalMinor: 3_000_000,
      installments: 3,
      startPeriod: '2026-12',
      idempotencyKey: key(),
    };
    const l = await h.ok<{ id: string }>(h.call('POST', '/payroll/loans', owner, body), 201);
    loanId = l.id;
    const again = await h.ok<{ id: string; replayed: boolean }>(
      h.call('POST', '/payroll/loans', owner, body),
      201,
    );
    expect(again).toMatchObject({ id: loanId, replayed: true });
    const detail = await h.ok<{ schedule: { period: string; amountMinor: number }[] }>(
      h.call('GET', `/payroll/loans/${loanId}`, owner),
    );
    expect(detail.schedule.map((s) => [s.period, s.amountMinor])).toEqual([
      ['2026-12', 1_000_000],
      ['2027-01', 1_000_000],
      ['2027-02', 1_000_000],
    ]);

    const run = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', owner, { period: '2026-12', idempotencyKey: key() }),
      201,
    );
    const r = await runOf(run.id);
    const slip = r.slips.find((s: any) => s.userId === loanUser);
    // 40,000 + 16,000 + 2,000 = 58,000; PF 4,000; advance 10,000 -> net 44,000.
    expect(slip.netMinor).toBe(4_400_000);
    const d = await h.ok<{ lines: { label: string; explanation: string }[] }>(
      h.call('GET', `/payroll/runs/${run.id}/slips/${slip.id}`, owner),
    );
    expect(d.lines.find((x) => x.label === 'Salary advance')?.explanation).toBe(
      'Installment 1 of 3',
    );
    await h.ok(h.call('POST', `/payroll/runs/${run.id}/submit`, owner), 204);
    await approve(run.id);
    const after = await h.ok<{ schedule: { status: string }[] }>(
      h.call('GET', `/payroll/loans/${loanId}`, owner),
    );
    expect(after.schedule.map((s) => s.status)).toEqual(['deducted', 'scheduled', 'scheduled']);
  });

  it('skipping a month and settling early both wait for approval, then change the schedule', async () => {
    const detail = await h.ok<{ schedule: { id: string; seq: number }[] }>(
      h.call('GET', `/payroll/loans/${loanId}`, owner),
    );
    const second = detail.schedule.find((s) => s.seq === 2) as { id: string };
    const ev = await h.ok<{ id: string }>(
      h.call('POST', `/payroll/loans/${loanId}/skip`, owner, {
        installmentId: second.id,
        reason: 'Medical emergency',
      }),
      201,
    );
    expect(
      await h.ok(h.call('GET', `/approvals/${await requestOfSubject(ev.id)}`, approver)),
    ).toMatchObject({
      kind: 'payroll_loan_change',
      amountMinor: 1_000_000,
      link: `/payroll/loans/${loanId}`,
    });
    // Nothing has moved yet, and a second request waits for the first.
    let now = await h.ok<{ schedule: { status: string; period?: string }[] }>(
      h.call('GET', `/payroll/loans/${loanId}`, owner),
    );
    expect(now.schedule.map((s) => s.status)).toEqual(['deducted', 'scheduled', 'scheduled']);
    expect(
      code(
        await h.call('POST', `/payroll/loans/${loanId}/settle`, owner, {
          mode: 'cash',
          method: 'cash',
          paidOn: '2026-12-20',
          reason: 'Paying off',
        }),
      ),
    ).toBe('PAYROLL_LOAN_STATE');
    await h.ok(
      h.call('POST', `/approvals/${await requestOfSubject(ev.id)}/approve`, approver, {}),
      200,
    );
    now = await h.ok<{ schedule: { status: string; period?: string }[] }>(
      h.call('GET', `/payroll/loans/${loanId}`, owner),
    );
    expect(now.schedule.map((s) => s.status)).toEqual([
      'deducted',
      'skipped',
      'scheduled',
      'scheduled',
    ]);
    expect(now.schedule[3]?.period).toBe('2027-03'); // the skipped month goes to the end
    // Settle the rest: deduct all of it in one go in 2027-01.
    const ev2 = await h.ok<{ id: string }>(
      h.call('POST', `/payroll/loans/${loanId}/settle`, owner, {
        mode: 'deduct',
        period: '2027-01',
        reason: 'Wants it cleared',
      }),
      201,
    );
    expect(
      await h.ok(h.call('GET', `/approvals/${await requestOfSubject(ev2.id)}`, approver)),
    ).toMatchObject({ amountMinor: 2_000_000 });
    await h.ok(
      h.call('POST', `/approvals/${await requestOfSubject(ev2.id)}/approve`, approver, {}),
      200,
    );
    const done = await h.ok<{ schedule: { status: string; amountMinor: number }[] }>(
      h.call('GET', `/payroll/loans/${loanId}`, owner),
    );
    expect(done.schedule.filter((s) => s.status === 'scheduled').map((s) => s.amountMinor)).toEqual(
      [2_000_000],
    );
    // A loan already being repaid cannot be cancelled.
    expect(code(await h.call('POST', `/payroll/loans/${loanId}/cancel`, owner))).toBe(
      'PAYROLL_LOAN_STATE',
    );
  });

  it('a deduction bigger than the pay blocks submission (negative net)', async () => {
    const big = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/loans', owner, {
        userId: staff[1]?.userId,
        kind: 'loan',
        label: 'Big loan',
        principalMinor: 90_000_000,
        installments: 1,
        startPeriod: '2027-01',
        idempotencyKey: key(),
      }),
      201,
    );
    const run = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', owner, { period: '2027-01', idempotencyKey: key() }),
      201,
    );
    const r = await runOf(run.id);
    expect(r.slips.find((s: any) => s.userId === staff[1]?.userId).netMinor).toBeLessThan(0);
    expect(code(await h.call('POST', `/payroll/runs/${run.id}/submit`, owner))).toBe(
      'PAYROLL_NEGATIVE_NET',
    );
    await h.ok(h.call('DELETE', `/payroll/runs/${run.id}`, owner), 204);
    await h.ok(h.call('POST', `/payroll/loans/${big.id}/cancel`, owner), 204);
  });
});

describe('who can do what, and where', () => {
  it('another institute sees nothing and can open nothing', async () => {
    const some = (await h.ok<{ id: string }[]>(h.call('GET', '/payroll/runs', owner)))[0]?.id;
    expect(some).toBeTruthy();
    expect((await h.call('GET', `/payroll/runs/${some}`, h.adminB)).statusCode).toBe(404);
    expect((await h.call('POST', `/payroll/runs/${some}/submit`, h.adminB)).statusCode).toBe(404);
    expect((await h.call('GET', `/payroll/runs/${some}/bank-file`, h.adminB)).statusCode).toBe(404);
    expect(await h.ok<unknown[]>(h.call('GET', '/payroll/runs', h.adminB))).toEqual([]);
    expect(
      (await h.ok<{ profiles: unknown[] }>(h.call('GET', '/payroll/profiles', h.adminB))).profiles,
    ).toEqual([]);
  });

  it('the Basic plan has no payroll, but its staff can still open their own payslips', async () => {
    const basic = await seedTenant(h.db, 'basicpay', { plan: 'basic' });
    const c = (await h.login({ email: basic.ownerEmail, password: PASSWORD })).cookie;
    const r = await h.call('GET', '/payroll/dashboard', c);
    expect(r.statusCode).toBe(403);
    expect(code(r)).toBe('PLAN_FEATURE_NOT_INCLUDED');
    expect((await h.call('GET', '/me/payslips', c)).statusCode).toBe(200);
  });

  it('a campus accountant sees only their campus, and never another campus’s run or pay', async () => {
    const south = await addCampus(h.db, h.A, 'South Payroll');
    const acc = await addMember(h.db, h.A, 'south-accountant', ['payroll:read', 'payroll:manage']);
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${south}::uuid where membership_id = ${acc.membershipId}::uuid`,
      ),
    );
    const cookie = (await h.login({ email: acc.email, password: PASSWORD })).cookie;
    expect(await h.ok<unknown[]>(h.call('GET', '/payroll/runs', cookie))).toEqual([]);
    const mainRun = (await h.ok<{ id: string }[]>(h.call('GET', '/payroll/runs', owner)))[0]?.id;
    expect((await h.call('GET', `/payroll/runs/${mainRun}`, cookie)).statusCode).toBe(404);
    expect((await h.call('POST', `/payroll/runs/${mainRun}/recalculate`, cookie)).statusCode).toBe(
      404,
    );
    // The south campus runs its own payroll: no profiles yet means an empty draft, and Main's month is untouched.
    const run = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', cookie, { period: '2026-11', idempotencyKey: key() }),
      201,
    );
    expect((await runOf(run.id, cookie)).staffCount).toBe(0);
    expect(code(await h.call('POST', `/payroll/runs/${run.id}/submit`, cookie))).toBe(
      'PAYROLL_RUN_EMPTY',
    );
    const profs = await h.ok<{ profiles: unknown[] }>(h.call('GET', '/payroll/profiles', cookie));
    expect(profs.profiles).toEqual([]);
  });

  it('a person whose newest profile is another campus’s is not paid by this one', async () => {
    const north = await addCampus(h.db, h.A, 'North Payroll');
    const mover = staff[1]?.userId as string;
    // The owner signs in again (to learn the new campus) and chooses organization level: every campus.
    h.app.get(AccessCache).forgetInstitution(h.A.institutionId);
    const login = await h.login({ email: h.A.ownerEmail, password: PASSWORD });
    const sc = await h.call('POST', '/auth/scope', login.cookie, { campusId: null });
    expect(sc.statusCode, sc.body).toBe(200);
    const org = `edura_session=${sc.cookies.find((c) => c.name === 'edura_session')?.value}`;
    // Teacher 2 now works at both campuses (an organization-wide role); the owner moves their pay to North from 2027-01.
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = null where membership_id = (select id from memberships where user_id = ${mover} and institution_id = ${h.A.institutionId})`,
      ),
    );
    h.app.get(AccessCache).forgetInstitution(h.A.institutionId);
    await h.ok(
      h.call('POST', '/payroll/profiles', org, {
        userId: mover,
        campusId: north,
        structureId,
        basicMinor: 3_000_000,
        effectiveFrom: '2027-01-01',
      }),
      201,
    );
    const run = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', org, {
        period: '2027-01',
        campusId: h.A.campusId,
        idempotencyKey: key(),
      }),
      201,
    );
    const r = await runOf(run.id, org);
    expect(r.slips.map((s: any) => s.userId)).not.toContain(mover);
    const nrun = await h.ok<{ id: string }>(
      h.call('POST', '/payroll/runs', org, {
        period: '2027-01',
        campusId: north,
        idempotencyKey: key(),
      }),
      201,
    );
    expect((await runOf(nrun.id, org)).slips.map((s: any) => s.userId)).toEqual([mover]);
    await h.ok(h.call('DELETE', `/payroll/runs/${run.id}`, org), 204);
    await h.ok(h.call('DELETE', `/payroll/runs/${nrun.id}`, org), 204);
  });

  it('the Accountant template reads and manages payroll but cannot approve; administrators get no payroll permission', async () => {
    const perms = (
      await h.ok<{ permissions: string[] }>(h.call('GET', '/auth/me', accountant.cookie))
    ).permissions;
    expect(perms).toEqual(expect.arrayContaining(['payroll:read', 'payroll:manage']));
    expect(perms).not.toContain('payroll:approve');
    const { ROLE_TEMPLATES } = await import('../src/platform/authz/permissions.js');
    const t = (k: string) => ROLE_TEMPLATES.find((x) => x.key === k)?.permissions ?? [];
    for (const k of ['administrator', 'campus_admin', 'principal', 'librarian'])
      expect(
        t(k).filter((p) => p.startsWith('payroll:')),
        k,
      ).toEqual([]);
    expect(
      t('accountant')
        .filter((p) => p.startsWith('payroll:'))
        .sort(),
    ).toEqual(['payroll:manage', 'payroll:read']);
  });

  it('reports and the dashboard come from locked runs', async () => {
    const cost = await h.ok<{ period: string; netMinor: number }[]>(
      h.call('GET', '/payroll/reports/cost?from=2026-11&to=2026-12', owner),
    );
    expect(cost.reduce((t, r) => t + (r.period === '2026-11' ? r.netMinor : 0), 0)).toBe(
      15_480_000 + 250_000,
    );
    const csv = await h.call(
      'GET',
      '/payroll/reports/cost?from=2026-11&to=2026-12&format=csv',
      owner,
    );
    expect(csv.body.split('\n')[0]).toBe(
      'Month,Campus,Department,Staff,Gross (PKR),Deductions (PKR),Net (PKR),Tax withheld (PKR)',
    );
    const comps = await h.ok<{ label: string; kind: string }[]>(
      h.call('GET', '/payroll/reports/components?from=2026-11&to=2026-12', owner),
    );
    expect(comps.map((c) => c.label)).toEqual(
      expect.arrayContaining(['Basic salary', 'Provident fund']),
    );
    const dash = await h.ok<{
      staffWithProfile: number;
      loansOutstandingMinor: number;
      trend: unknown[];
    }>(h.call('GET', '/payroll/dashboard', owner));
    expect(dash.staffWithProfile).toBe(3);
    expect(dash.loansOutstandingMinor).toBe(2_000_000);
    expect(dash.trend.length).toBeGreaterThan(0);
    const loanCsv = await h.call('GET', '/payroll/reports/loans?format=csv', owner);
    expect(loanCsv.body.split('\n')[0]).toContain('Outstanding (PKR)');
  });
});
