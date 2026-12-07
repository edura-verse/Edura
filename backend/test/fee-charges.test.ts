import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayFor } from '../src/modules/academics/application/academics.service.js';
import { lateUnits } from '../src/modules/fees/application/late-fees.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let ctx: Parameters<H['db']['withTenant']>[0];
beforeAll(async () => {
  h = await harness();
  ctx = {
    tenantId: h.A.institutionId,
    actorUserId: h.A.ownerUserId,
    campus: { campusId: h.A.campusId },
  };
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const daysAgo = async (n: number) => {
  const d = new Date(`${await h.db.withTenant(ctx, todayFor)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

type V = {
  id: string;
  studentUserId: string;
  amountMinor: number;
  baseMinor: number;
  charges: { label: string; amountMinor: number }[];
  lateFee: { mode: string; amountMinor: number } | null;
  lateFeeChargedMinor: number;
  balanceMinor: number;
};

async function voucher(body: Record<string, unknown>) {
  const k = await h.student(h.adminA);
  await h.ok(
    h.call('POST', '/fees/vouchers', h.adminA, {
      title: 'Tuition fee',
      amountPkr: 5000,
      studentUserIds: [k.userId],
      ...body,
    }),
    201,
  );
  const list = await h.ok<V[]>(h.call('GET', '/fees/vouchers', h.adminA));
  return (list.find((v) => v.studentUserId === k.userId) as V).id;
}

describe('voucher extra charges and late-fee rules', () => {
  it('itemises extra charges and adds them to the amount', async () => {
    const id = await voucher({
      dueOn: await daysAgo(-10),
      charges: [{ label: 'Air conditioning', amountPkr: 1500 }],
    });
    const v = await h.ok<V>(h.call('GET', `/fees/vouchers/${id}`, h.adminA));
    expect(v.amountMinor).toBe(650_000);
    expect(v.baseMinor).toBe(500_000);
    expect(v.charges).toEqual([{ label: 'Air conditioning', amountMinor: 150_000 }]);
    expect(v.lateFee).toBeNull();
    const bad = await h.call('POST', '/fees/vouchers', h.adminA, {
      title: 'x fee',
      amountPkr: 1,
      dueOn: await daysAgo(0),
      allActive: true,
      charges: [{ label: 'A', amountPkr: 1 }],
    });
    expect(bad.statusCode).toBe(400);
  }, 60_000);

  it('a per-day late fee catches up on every missed day, once, even when read at the same time', async () => {
    const id = await voucher({ dueOn: await daysAgo(10), lateFee: { mode: 'day', amountPkr: 20 } });
    await Promise.all([1, 2, 3].map(() => h.call('GET', '/fees/vouchers', h.adminA)));
    const v = await h.ok<V>(h.call('GET', `/fees/vouchers/${id}`, h.adminA));
    expect(v.lateFee).toEqual({ mode: 'day', amountMinor: 2000 });
    expect(v.lateFeeChargedMinor).toBe(20_000); // 10 days x PKR 20
    expect(v.amountMinor).toBe(520_000);
    // The manual "Charge late fees" run leaves vouchers with their own rule alone.
    await h.ok(h.call('POST', '/finance/late-fees', h.adminA, { amountMinor: 50_000 }));
    const again = await h.ok<V>(h.call('GET', `/fees/vouchers/${id}`, h.adminA));
    expect(again.lateFeeChargedMinor).toBe(20_000);
  }, 60_000);

  it('stops charging once the voucher is paid in full', async () => {
    const id = await voucher({
      dueOn: await daysAgo(3),
      lateFee: { mode: 'once', amountPkr: 300 },
    });
    const v = await h.ok<V>(h.call('GET', `/fees/vouchers/${id}`, h.adminA));
    expect(v.lateFeeChargedMinor).toBe(30_000);
    await h.ok(
      h.call('POST', `/fees/vouchers/${id}/payments`, h.adminA, {
        amountPkr: v.balanceMinor / 100,
        receivedOn: await daysAgo(0),
        method: 'cash',
      }),
      201,
    );
    const paid = await h.ok<V>(h.call('GET', `/fees/vouchers/${id}`, h.adminA));
    expect(paid.balanceMinor).toBe(0);
  }, 60_000);

  it('deletes a voucher only while nothing is recorded against it', async () => {
    const id = await voucher({ dueOn: await daysAgo(-10) });
    const t = await h.teacher(h.adminA);
    expect((await h.call('DELETE', `/fees/vouchers/${id}`, t.cookie)).statusCode).toBe(403);
    expect((await h.call('DELETE', `/fees/vouchers/${id}`, h.adminB)).statusCode).toBe(404);
    expect((await h.call('DELETE', `/fees/vouchers/${id}`, h.adminA)).statusCode).toBe(204);
    expect((await h.call('GET', `/fees/vouchers/${id}`, h.adminA)).statusCode).toBe(404);

    const paid = await voucher({ dueOn: await daysAgo(-10) });
    await h.ok(
      h.call('POST', `/fees/vouchers/${paid}/payments`, h.adminA, {
        amountPkr: 100,
        receivedOn: await daysAgo(0),
        method: 'cash',
      }),
      201,
    );
    const late = await voucher({
      dueOn: await daysAgo(2),
      lateFee: { mode: 'once', amountPkr: 50 },
    });
    await h.ok(h.call('GET', `/fees/vouchers/${late}`, h.adminA)); // accrues the late fee
    for (const kept of [paid, late]) {
      const r = await h.call('DELETE', `/fees/vouchers/${kept}`, h.adminA);
      expect(r.statusCode).toBe(409);
      expect(r.json().code).toBe('VOUCHER_HAS_RECORDS');
    }
  }, 60_000);

  it('bulk delete removes the untouched vouchers and keeps the rest', async () => {
    const due = await daysAgo(-10);
    const [a, b, paid] = [
      await voucher({ dueOn: due }),
      await voucher({ dueOn: due }),
      await voucher({ dueOn: due }),
    ];
    await h.ok(
      h.call('POST', `/fees/vouchers/${paid}/payments`, h.adminA, {
        amountPkr: 100,
        receivedOn: await daysAgo(0),
        method: 'cash',
      }),
      201,
    );
    const t = await h.teacher(h.adminA);
    expect((await h.call('POST', '/fees/vouchers/delete', t.cookie, { ids: [a] })).statusCode).toBe(
      403,
    );
    expect((await h.call('POST', '/fees/vouchers/delete', h.adminA, { ids: [] })).statusCode).toBe(
      400,
    );
    // Another school's admin finds nothing to delete.
    expect(await h.ok(h.call('POST', '/fees/vouchers/delete', h.adminB, { ids: [a] }))).toEqual({
      deleted: 0,
      kept: 0,
    });
    const r = await h.ok(
      h.call('POST', '/fees/vouchers/delete', h.adminA, { ids: [a, b, paid, a] }),
    );
    expect(r).toEqual({ deleted: 2, kept: 1 });
    const left = (await h.ok<V[]>(h.call('GET', '/fees/vouchers', h.adminA))).map((v) => v.id);
    expect(left).toContain(paid);
    expect(left).not.toContain(a);
    expect(left).not.toContain(b);
  }, 60_000);

  it('counts late days, weeks and months from the first late day', async () => {
    const cases: [string, string, string, number][] = [
      ['day', '2026-01-10', '2026-01-11', 1],
      ['day', '2026-01-10', '2026-01-20', 10],
      ['week', '2026-01-10', '2026-01-11', 1],
      ['week', '2026-01-10', '2026-01-17', 1],
      ['week', '2026-01-10', '2026-01-18', 2],
      ['month', '2026-01-10', '2026-01-11', 1],
      ['month', '2026-01-10', '2026-02-10', 1],
      ['month', '2026-01-10', '2026-02-11', 2],
      ['month', '2026-01-31', '2026-02-28', 1],
      ['month', '2026-01-31', '2026-03-01', 2],
      ['month', '2026-01-31', '2026-03-31', 2],
      ['month', '2026-01-31', '2026-04-01', 3],
      ['month', '2025-12-15', '2026-01-16', 2],
      ['once', '2026-01-10', '2026-09-01', 1],
    ];
    for (const [mode, due, today, want] of cases) {
      const r = await h.db.withTenant(ctx, (tx) =>
        tx.execute<{ u: number }>(
          sql`select ${lateUnits(today)} as u from (select ${mode}::text as late_fee_mode, ${due}::date as due_on) v`,
        ),
      );
      expect(r.rows[0]?.u, `${mode} ${due} -> ${today}`).toBe(want);
    }
  });
});
