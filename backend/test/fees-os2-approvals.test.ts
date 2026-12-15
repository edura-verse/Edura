import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, PASSWORD, seedTenant, type Tenant } from './fixtures.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let T: Tenant;
let owner: string;
let clerk: string;
let boss: string;
const uuid = () => crypto.randomUUID();
const raw = <R>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, fn as never) as Promise<R>;
const FEES = ['fees:read', 'fees:manage', 'finance:read', 'finance:manage'] as const;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000' });
  T = await seedTenant(h.db, 'feeappr');
  owner = (await h.login({ email: T.ownerEmail, password: PASSWORD })).cookie;
  const login = async (label: string, perms: Parameters<typeof addMember>[3]) =>
    (await h.login({ email: (await addMember(h.db, T, label, perms)).email, password: PASSWORD }))
      .cookie;
  clerk = await login('clerk', [...FEES]);
  boss = await login('boss', [...FEES]); // a second finance:manage holder: may decide the clerk's requests
}, 180_000);
afterAll(async () => {
  await h?.close();
});

type Voucher = { id: string; title: string; balanceMinor: number; amountMinor: number };
async function paidVoucher(pkr: number) {
  const k = await h.student(owner);
  const title = `V ${uuid().slice(0, 8)}`;
  await h.ok(
    h.call('POST', '/fees/vouchers', owner, {
      title,
      amountPkr: pkr,
      dueOn: '2099-12-31',
      studentUserIds: [k.userId],
    }),
    201,
  );
  const rec = () =>
    h.ok<{ vouchers: Voucher[] }>(h.call('GET', `/fees/students/${k.userId}`, owner));
  const v = (await rec()).vouchers.find((x) => x.title === title) as Voucher;
  await h.ok(
    h.call('POST', `/fees/vouchers/${v.id}/payments`, owner, {
      amountPkr: pkr,
      receivedOn: '2026-03-05',
      method: 'cash',
    }),
    201,
  );
  return {
    v,
    k,
    balance: async () => (await rec()).vouchers.find((x) => x.title === title)?.balanceMinor,
  };
}
const refund = (cookie: string, id: string, amountMinor: number) =>
  h.ok<{ id: string; status: string }>(
    h.call('POST', `/fees/vouchers/${id}/refunds`, cookie, {
      amountMinor,
      method: 'cash',
      reason: 'Withdrew',
      refundedOn: '2026-03-06',
    }),
    201,
  );
/** The approval request behind a fee request. */
const approvalOf = async (kind: string, subjectId: string) =>
  (
    await raw<{ rows: { id: string }[] }>((tx) =>
      tx.execute(
        sql`select id from approval_requests where kind = ${kind} and subject_id = ${subjectId}`,
      ),
    )
  ).rows[0]?.id as string;
const decide = (
  cookie: string,
  id: string,
  action: 'approve' | 'reject' | 'cancel',
  body: object = {},
) => h.call('POST', `/approvals/${id}/${action}`, cookie, body);
const refunds = async (voucherId: string) =>
  (
    await raw<{ rows: { n: number }[] }>((tx) =>
      tx.execute(sql`select count(*)::int as n from fee_refunds where voucher_id = ${voucherId}`),
    )
  ).rows[0]?.n;

describe('fee approvals through the engine', () => {
  it('a refund waits for someone else; nobody approves their own; approval writes the refund', async () => {
    const { v, balance } = await paidVoucher(3000);
    const r = await refund(clerk, v.id, 100_000);
    expect(r.status).toBe('pending');
    const ap = await approvalOf('fee_refund', r.id);
    expect(ap).toBeTruthy();
    // The clerk's own request cannot be approved by the clerk.
    const own = await decide(clerk, ap, 'approve');
    expect(own.json().code).toBe('APPROVAL_OWN_REQUEST');
    expect(await refunds(v.id)).toBe(0);
    expect(await balance()).toBe(0);
    // The other finance manager has it in the queue and approves.
    const queue = await h.ok<{ items: { id: string; kind: string }[] }>(
      h.call('GET', '/approvals?view=queue', boss),
    );
    expect(queue.items.some((q) => q.id === ap && q.kind === 'fee_refund')).toBe(true);
    await h.ok(decide(boss, ap, 'approve', { note: 'ok' }));
    expect(await refunds(v.id)).toBe(1);
    expect(await balance()).toBe(100_000); // 3,000 - 3,000 + 1,000
    const list = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/fees/requests?kind=refund', owner),
    );
    expect(list.find((x) => x.id === r.id)?.status).toBe('approved');
    // Already decided: a second approval changes nothing.
    expect((await decide(boss, ap, 'approve')).statusCode).toBeGreaterThanOrEqual(400);
    expect(await refunds(v.id)).toBe(1);
  }, 60_000);

  it('a rejection needs a reason and writes nothing; the requester can withdraw', async () => {
    const { v } = await paidVoucher(2000);
    const r = await refund(clerk, v.id, 50_000);
    const ap = await approvalOf('fee_refund', r.id);
    expect((await decide(boss, ap, 'reject', { reason: 'no' })).statusCode).toBe(400);
    await h.ok(decide(boss, ap, 'reject', { reason: 'Not eligible' }));
    expect(await refunds(v.id)).toBe(0);
    const rows = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/fees/requests?kind=refund', owner),
    );
    expect(rows.find((x) => x.id === r.id)?.status).toBe('rejected');
    const r2 = await refund(clerk, v.id, 50_000);
    await h.ok(
      decide(clerk, await approvalOf('fee_refund', r2.id), 'cancel', { reason: 'Mistake' }),
    );
    const after = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/fees/requests?kind=refund', owner),
    );
    expect(after.find((x) => x.id === r2.id)?.status).toBe('cancelled');
    expect(await refunds(v.id)).toBe(0);
  }, 60_000);

  it('above PKR 50,000 a second step needs an approvals:manage holder', async () => {
    const { v } = await paidVoucher(100_000);
    const r = await refund(clerk, v.id, 6_000_000);
    const ap = await approvalOf('fee_refund', r.id);
    await h.ok(decide(boss, ap, 'approve')); // step 1 (finance:manage)
    expect(await refunds(v.id)).toBe(0); // still waiting
    expect((await decide(boss, ap, 'approve')).statusCode).toBeGreaterThanOrEqual(400); // boss cannot do step 2
    await h.ok(decide(owner, ap, 'approve')); // owner holds approvals:manage
    expect(await refunds(v.id)).toBe(1);
  }, 60_000);

  it('a concession starts only when approved', async () => {
    const k = await h.student(owner);
    const c = await h.ok<{ id: string; status: string }>(
      h.call('POST', '/fees/concessions', clerk, {
        studentUserId: k.userId,
        kind: 'scholarship',
        bps: 5000,
        fromDate: '2026-01-01',
        reason: 'Merit',
      }),
      201,
    );
    expect(c.status).toBe('pending');
    const ap = await approvalOf('fee_concession', c.id);
    await h.ok(decide(boss, ap, 'approve'));
    const list = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/fees/concessions', owner),
    );
    expect(list.find((x) => x.id === c.id)?.status).toBe('active');
    // Rejected: final.
    const c2 = await h.ok<{ id: string }>(
      h.call('POST', '/fees/concessions', clerk, {
        studentUserId: k.userId,
        kind: 'discount',
        bps: 1000,
        fromDate: '2026-01-01',
        reason: 'Other',
      }),
      201,
    );
    await h.ok(
      decide(boss, await approvalOf('fee_concession', c2.id), 'reject', { reason: 'Not allowed' }),
    );
    expect(
      (
        await h.ok<{ id: string; status: string }[]>(h.call('GET', '/fees/concessions', owner))
      ).find((x) => x.id === c2.id)?.status,
    ).toBe('rejected');
  }, 60_000);

  it('a large reduction waits for approval and is applied by it', async () => {
    await h.ok(
      h.call('PUT', '/fees/adjustment-threshold', owner, { thresholdMinor: 1_000_000 }),
      204,
    );
    try {
      const k = await h.student(owner);
      const title = `Big ${uuid().slice(0, 6)}`;
      await h.ok(
        h.call('POST', '/fees/vouchers', owner, {
          title,
          amountPkr: 50_000,
          dueOn: '2099-12-31',
          studentUserIds: [k.userId],
        }),
        201,
      );
      const v = (
        await h.ok<{ vouchers: Voucher[] }>(h.call('GET', `/fees/students/${k.userId}`, owner))
      ).vouchers.find((x) => x.title === title) as Voucher;
      const adj = await h.ok<{ id: string; status: string }>(
        h.call('POST', `/finance/vouchers/${v.id}/adjustments`, clerk, {
          kind: 'waiver',
          amountMinor: 1_000_000,
          reason: 'Hardship',
        }),
        201,
      );
      expect(adj.status).toBe('pending_approval');
      const net = async () =>
        (
          await h.ok<{ vouchers: Voucher[] }>(h.call('GET', `/fees/students/${k.userId}`, owner))
        ).vouchers.find((x) => x.title === title)?.amountMinor;
      expect(await net()).toBe(5_000_000);
      await h.ok(decide(boss, await approvalOf('fee_adjustment_high', adj.id), 'approve'));
      expect(await net()).toBe(4_000_000);
    } finally {
      await h.ok(h.call('PUT', '/fees/adjustment-threshold', owner, { thresholdMinor: null }), 204);
    }
  }, 60_000);

  it('when the institute switches approval off for refunds, they are recorded at once', async () => {
    const { v, balance } = await paidVoucher(1000);
    await h.ok(
      h.call('PUT', '/approvals/rules/fee_refund', owner, {
        steps: [{ permission: 'finance:manage' }],
        active: false,
      }),
    );
    try {
      const r = await refund(clerk, v.id, 30_000);
      expect(r.status).toBe('approved');
      expect(await refunds(v.id)).toBe(1);
      expect(await balance()).toBe(30_000);
    } finally {
      await h.ok(h.call('DELETE', '/approvals/rules/fee_refund', owner));
    }
    // Back on: waits again.
    expect((await refund(clerk, v.id, 10_000)).status).toBe('pending');
  }, 60_000);
});
