import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { harness, uniq } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let admin: string;
beforeAll(async () => {
  h = await harness();
  admin = h.adminA;
  await h.ok(
    h.call('POST', '/academics/sessions', admin, {
      name: `S ${uniq()}`,
      startsOn: '2026-04-01',
      endsOn: '2027-03-31',
      isCurrent: true,
    }),
    201,
  );
});
afterAll(() => h.close());

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
type Voucher = {
  id: string;
  studentUserId: string;
  amountMinor: number;
  grossMinor: number;
  adjustmentsMinor: number;
  paidMinor: number;
  balanceMinor: number;
  status: string;
  title: string;
};
const vouchers = () => h.ok<Voucher[]>(h.call('GET', '/fees/vouchers', admin));

async function classWithStudents(n: number) {
  const sec = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', admin, { name: `Sec ${uniq()}` }),
      201,
    )
  ).id;
  const cls = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', admin, { sectionId: sec, name: `Cls ${uniq()}` }),
      201,
    )
  ).id;
  const kids = [];
  for (let i = 0; i < n; i++) kids.push(await h.student(admin));
  await h.ok(
    h.call('POST', `/academics/classes/${cls}/students`, admin, {
      studentUserIds: kids.map((k) => k.userId),
    }),
  );
  return { cls, kids };
}

describe('fee structures and voucher generation', () => {
  it('creates one voucher per class student per period, and never duplicates', async () => {
    const { cls, kids } = await classWithStudents(2);
    const st = await h.ok<{ id: string }>(
      h.call('POST', '/finance/structures', admin, {
        name: `Tuition ${uniq()}`,
        kind: 'monthly',
        amountMinor: 250000,
        classId: cls,
      }),
      201,
    );
    const first = await h.ok<{ created: number; skipped: number }>(
      h.call('POST', `/finance/structures/${st.id}/generate`, admin, {
        period: '2026-05',
        dueOn: '2026-05-10',
      }),
    );
    expect(first).toEqual({ created: 2, skipped: 0 });
    const again = await h.ok<{ created: number; skipped: number }>(
      h.call('POST', `/finance/structures/${st.id}/generate`, admin, {
        period: '2026-05',
        dueOn: '2026-05-10',
      }),
    );
    expect(again).toEqual({ created: 0, skipped: 2 });
    const next = await h.ok<{ created: number }>(
      h.call('POST', `/finance/structures/${st.id}/generate`, admin, {
        period: '2026-06',
        dueOn: '2026-06-10',
      }),
    );
    expect(next.created).toBe(2);
    const mine = (await vouchers()).filter((v) => kids.some((k) => k.userId === v.studentUserId));
    expect(mine).toHaveLength(4);
    expect(mine.every((v) => v.amountMinor === 250000)).toBe(true);
    const bad = await h.call('POST', '/finance/structures', admin, {
      name: 'x',
      kind: 'monthly',
      amountMinor: 0,
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe('adjustments, partial and full payments keep balances exact', () => {
  it('applies a scholarship, takes partial then full payment, and rejects overpayment', async () => {
    const kid = await h.student(admin);
    await h.ok(
      h.call('POST', '/fees/vouchers', admin, {
        title: `Fee ${uniq()}`,
        amountPkr: 1000,
        dueOn: '2099-01-01',
        studentUserIds: [kid.userId],
      }),
      201,
    );
    const v = (await vouchers()).find((x) => x.studentUserId === kid.userId) as Voucher;
    expect(v).toMatchObject({ amountMinor: 100000, balanceMinor: 100000, status: 'unpaid' });

    const adj = await h.ok<{ netMinor: number }>(
      h.call('POST', `/finance/vouchers/${v.id}/adjustments`, admin, {
        kind: 'scholarship',
        amountMinor: 25000,
        reason: 'Merit scholarship, approved by principal',
      }),
      201,
    );
    expect(adj.netMinor).toBe(75000);
    // a reason is mandatory
    expect(
      (
        await h.call('POST', `/finance/vouchers/${v.id}/adjustments`, admin, {
          kind: 'discount',
          amountMinor: 100,
          reason: '',
        })
      ).statusCode,
    ).toBe(400);

    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, admin, {
        amountPkr: 300,
        receivedOn: today,
        method: 'cash',
      }),
      201,
    );
    const partial = (await vouchers()).find((x) => x.id === v.id) as Voucher;
    expect(partial).toMatchObject({
      grossMinor: 100000,
      adjustmentsMinor: -25000,
      amountMinor: 75000,
      paidMinor: 30000,
      balanceMinor: 45000,
      status: 'partial',
    });

    // cannot discount below what was already paid
    const tooMuch = await h.call('POST', `/finance/vouchers/${v.id}/adjustments`, admin, {
      kind: 'waiver',
      amountMinor: 50000,
      reason: 'waive the rest',
    });
    expect(tooMuch.json().code).toBe('FEE_ADJUSTMENT_EXCEEDS');
    // cannot pay more than the net owed
    expect(
      (
        await h.call('POST', `/fees/vouchers/${v.id}/payments`, admin, {
          amountPkr: 451,
          receivedOn: today,
          method: 'cash',
        })
      ).json().code,
    ).toBe('FEE_OVERPAYMENT');
    const last = await h.ok<{ id: string; balanceMinor: number }>(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, admin, {
        amountPkr: 450,
        receivedOn: today,
        method: 'bank_transfer',
        reference: 'TXN1',
      }),
      201,
    );
    expect(last.balanceMinor).toBe(0);
    expect(((await vouchers()).find((x) => x.id === v.id) as Voucher).status).toBe('paid');
    const rec = await h.ok<{
      amountMinor: number;
      student: string;
      balanceMinor: number;
      school: { name: string };
    }>(h.call('GET', `/finance/receipts/${last.id}`, admin));
    expect(rec).toMatchObject({ amountMinor: 45000, balanceMinor: 0 });
    // the guardian sees the net amount for their own child only
    const g = await h.signIn({ email: kid.guardianEmail }, kid.guardianTemp as string);
    const mine = await h.ok<Voucher[]>(h.call('GET', '/me/fees', g));
    expect(mine.map((x) => x.id)).toEqual([v.id]);
    expect(mine[0]?.amountMinor).toBe(75000);
  });

  it('late fees are charged once to overdue unpaid vouchers', async () => {
    const kid = await h.student(admin);
    const title = `Late ${uniq()}`;
    await h.ok(
      h.call('POST', '/fees/vouchers', admin, {
        title,
        amountPkr: 500,
        dueOn: '2020-01-01',
        studentUserIds: [kid.userId],
      }),
      201,
    );
    const r1 = await h.ok<{ charged: number }>(
      h.call('POST', '/finance/late-fees', admin, { amountMinor: 5000, reason: 'Late fee' }),
    );
    expect(r1.charged).toBeGreaterThanOrEqual(1);
    const v = (await vouchers()).find((x) => x.title === title) as Voucher;
    expect(v).toMatchObject({ amountMinor: 55000, adjustmentsMinor: 5000, status: 'overdue' });
    const r2 = await h.ok<{ charged: number }>(
      h.call('POST', '/finance/late-fees', admin, { amountMinor: 5000, reason: 'Late fee' }),
    );
    expect(r2.charged).toBe(0);
    const log = await h.ok<{ kind: string; authorizedBy: string; reason: string }[]>(
      h.call('GET', '/finance/adjustments', admin),
    );
    expect(log.find((x) => x.kind === 'late_fee')).toMatchObject({ reason: 'Late fee' });
  });

  it('parallel payments cannot together exceed the balance', async () => {
    const kid = await h.student(admin);
    await h.ok(
      h.call('POST', '/fees/vouchers', admin, {
        title: `Par ${uniq()}`,
        amountPkr: 100,
        dueOn: '2099-01-01',
        studentUserIds: [kid.userId],
      }),
      201,
    );
    const v = (await vouchers()).find((x) => x.studentUserId === kid.userId) as Voucher;
    const rs = await Promise.all(
      [1, 2, 3].map(() =>
        h.call('POST', `/fees/vouchers/${v.id}/payments`, admin, {
          amountPkr: 60,
          receivedOn: today,
          method: 'cash',
        }),
      ),
    );
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(((await vouchers()).find((x) => x.id === v.id) as Voucher).paidMinor).toBe(6000);
  });
});

describe('income, expenses and overview', () => {
  it('totals ledger entries, excludes voided ones, exports CSV, and keeps an audit trail', async () => {
    const before = await h.ok<{
      ledger: { incomeMinor: number; expenseMinor: number };
      collectedMinor: number;
      netPositionMinor: number;
    }>(h.call('GET', '/finance/overview', admin));
    const inc = await h.ok<{ id: string }>(
      h.call('POST', '/finance/ledger', admin, {
        kind: 'income',
        category: 'Donations',
        amountMinor: 500000,
        onDate: today,
        reference: 'D-1',
      }),
      201,
    );
    await h.ok(
      h.call('POST', '/finance/ledger', admin, {
        kind: 'expense',
        category: '=HYPERLINK("x")',
        amountMinor: 120000,
        onDate: today,
        note: 'a, "quoted" note',
      }),
      201,
    );
    const mistake = await h.ok<{ id: string }>(
      h.call('POST', '/finance/ledger', admin, {
        kind: 'expense',
        category: 'Rent',
        amountMinor: 999999,
        onDate: today,
      }),
      201,
    );
    await h.ok(
      h.call('POST', `/finance/ledger/${mistake.id}/void`, admin, { reason: 'entered twice' }),
      204,
    );
    expect(
      (await h.call('POST', `/finance/ledger/${mistake.id}/void`, admin, { reason: 'again' }))
        .statusCode,
    ).toBe(404);
    const after = await h.ok<{
      ledger: { incomeMinor: number; expenseMinor: number };
      netPositionMinor: number;
    }>(h.call('GET', '/finance/overview', admin));
    expect(after.ledger.incomeMinor - before.ledger.incomeMinor).toBe(500000);
    expect(after.ledger.expenseMinor - before.ledger.expenseMinor).toBe(120000);
    expect(after.netPositionMinor - before.netPositionMinor).toBe(380000);
    const csv = await h.call('GET', `/finance/ledger/export?from=${today}&to=${today}`, admin);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain("'=HYPERLINK"); // formulas are neutralised
    expect(csv.body).toContain('"a, ""quoted"" note"');
    expect(csv.body).toContain('yes'); // voided flag
    const audit = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) =>
        tx.execute<{ n: number }>(
          `select count(*)::int as n from audit_log where action like 'finance.%'` as never,
        ),
    );
    expect(audit.rows[0]?.n).toBeGreaterThan(0);
    void inc;
  });

  it('shows who collected what', async () => {
    const t = await h.teacher(admin);
    void t;
    const rows = await h.ok<{ name: string; payments: number; totalMinor: number }[]>(
      h.call('GET', '/finance/collectors', admin),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.totalMinor).toBeGreaterThan(0);
  });
});

describe('finance permissions and isolation', () => {
  it('teachers cannot see or change finance; an accountant can; another school sees nothing', async () => {
    const t = await h.teacher(admin);
    for (const [m, u] of [
      ['GET', '/finance/overview'],
      ['GET', '/finance/ledger'],
      ['POST', '/finance/late-fees'],
      ['GET', '/finance/adjustments'],
    ] as const)
      expect(
        (await h.call(m, u, t.cookie, m === 'POST' ? { amountMinor: 1 } : undefined)).statusCode,
        u,
      ).toBe(403);
    const acct = await h.ok<{ email: string; tempPassword: string }>(
      h.call('POST', '/people/staff', admin, {
        name: 'Acc Ountant',
        email: `acc-${uniq()}@example.test`,
        roleKey: 'accountant',
      }),
      201,
    );
    const c = await h.signIn({ email: acct.email }, acct.tempPassword);
    expect((await h.call('GET', '/finance/overview', c)).statusCode).toBe(200);
    expect(
      (
        await h.call('POST', '/finance/ledger', c, {
          kind: 'expense',
          category: 'Supplies',
          amountMinor: 100,
          onDate: today,
        })
      ).statusCode,
    ).toBe(201);
    expect((await h.call('GET', '/members', c)).statusCode).toBe(403);

    const v = (await vouchers())[0] as Voucher;
    expect(
      (
        await h.call('POST', `/finance/vouchers/${v.id}/adjustments`, h.adminB, {
          kind: 'discount',
          amountMinor: 100,
          reason: 'cross-tenant',
        })
      ).statusCode,
    ).toBe(404);
    const other = await h.ok<{ vouchers: number; collectedMinor: number }>(
      h.call('GET', '/finance/overview', h.adminB),
    );
    expect(other).toMatchObject({ vouchers: 0, collectedMinor: 0 });
    expect((await h.call('GET', '/finance/overview', '')).statusCode).toBe(401);
  });
});
