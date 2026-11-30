import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

async function voucher(cookie: string, amountPkr: number, dueOn: string) {
  const k = await h.student(cookie);
  await h.ok(
    h.call('POST', '/fees/vouchers', cookie, {
      title: `V ${k.username}`,
      amountPkr,
      dueOn,
      studentUserIds: [k.userId],
    }),
    201,
  );
  const list = await h.ok<{ id: string; studentUserId: string }[]>(
    h.call('GET', '/fees/vouchers', cookie),
  );
  return (list.find((v) => v.studentUserId === k.userId) as { id: string }).id;
}
const lateRows = async (cookie: string, vid: string) =>
  (
    await h.ok<{ kind: string }[]>(h.call('GET', `/finance/adjustments?voucherId=${vid}`, cookie))
  ).filter((x) => x.kind === 'late_fee').length;

describe('finance audit fixes', () => {
  it('a late-fee run that overlaps another waits for it and does not charge the voucher twice', async () => {
    await h.ok(h.call('POST', '/finance/late-fees', h.adminA, { amountMinor: 50000 }));
    const vid = await voucher(h.adminA, 1000, '2020-01-10');
    const ctx = {
      tenantId: h.A.institutionId,
      actorUserId: h.A.ownerUserId,
      campus: { campusId: h.A.campusId },
    };
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let started!: () => void;
    const inserted = new Promise<void>((r) => {
      started = r;
    });
    // Run 1, held open and uncommitted: the service's own lock and insert.
    const run1 = h.db.withTenant(ctx, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`late-fees:${h.A.institutionId}`}, 0))`,
      );
      await tx.execute(sql`
        insert into fee_adjustments (institution_id, voucher_id, kind, amount_minor, reason, authorized_by)
        values (${h.A.institutionId}, ${vid}, 'late_fee', 50000, 'run 1', ${h.A.ownerUserId})`);
      started();
      await gate;
    });
    await inserted;
    const run2 = h.call('POST', '/finance/late-fees', h.adminA, { amountMinor: 50000 });
    await new Promise((r) => setTimeout(r, 300));
    release();
    await run1;
    const r2 = await run2;
    expect(r2.statusCode, r2.body).toBe(200);
    expect(r2.json()).toEqual({ charged: 0 });
    expect(await lateRows(h.adminA, vid)).toBe(1);
  }, 60_000);

  it('no adjustment or late fee can take a voucher past int4, and big totals still add up', async () => {
    const big = await voucher(h.adminB, 10_000_000, '2020-02-10'); // 1e9 paisa, overdue
    // Past int4 in one step: refused, and every read still works.
    const over = await h.call('POST', `/finance/vouchers/${big}/adjustments`, h.adminB, {
      kind: 'custom',
      amountMinor: 1_200_000_000,
      reason: 'one charge',
    });
    expect(over.statusCode, over.body).toBe(400);
    // Above the int4 column range: refused by validation.
    const huge = await h.call('POST', `/finance/vouchers/${big}/adjustments`, h.adminB, {
      kind: 'custom',
      amountMinor: 3_000_000_000,
      reason: 'one charge',
    });
    expect(huge.statusCode).toBe(400);
    // Right up to the limit is fine; a late fee on top is then skipped instead of overflowing.
    await h.ok(
      h.call('POST', `/finance/vouchers/${big}/adjustments`, h.adminB, {
        kind: 'custom',
        amountMinor: 1_147_483_647,
        reason: 'up to the limit',
      }),
      201,
    );
    await h.ok(h.call('POST', '/finance/late-fees', h.adminB, { amountMinor: 50000 }));
    expect(await lateRows(h.adminB, big)).toBe(0);
    // Two more PKR 10M vouchers take the school's totals well past int4.
    await voucher(h.adminB, 10_000_000, '2030-02-10');
    await voucher(h.adminB, 10_000_000, '2030-02-10');
    await h.ok(h.call('GET', '/fees/vouchers', h.adminB));
    const ov = await h.ok<{ generatedMinor: number; dueMinor: number }>(
      h.call('GET', '/finance/overview', h.adminB),
    );
    expect(ov.generatedMinor).toBe(3_000_000_000);
    expect(ov.dueMinor).toBe(3_000_000_000 + 1_147_483_647);
    const dash = await h.ok(h.call('GET', '/dashboard', h.adminB));
    expect(JSON.stringify(dash)).toContain(`"outstandingMinor":${3_000_000_000 + 1_147_483_647}`);
    // A correction still works.
    await h.ok(
      h.call('POST', `/finance/vouchers/${big}/adjustments`, h.adminB, {
        kind: 'waiver',
        amountMinor: 1_147_483_647,
        reason: 'undo it',
      }),
      201,
    );
  }, 120_000);

  it('a bare CR in ledger text cannot start a new CSV row with a formula', async () => {
    await h.ok(
      h.call('POST', '/finance/ledger', h.adminA, {
        kind: 'income',
        category: 'Fees',
        amountMinor: 500,
        onDate: '2026-02-01',
        reference: 'R1\r@SUM(1+1)',
        note: 'paid\r\n=1+1',
      }),
      201,
    );
    const r = await h.call('GET', '/finance/ledger/export', h.adminA);
    expect(r.statusCode).toBe(200);
    // Quote-aware split that ends a record on CR, LF or CRLF outside quotes, as CR-aware readers do.
    const firsts: string[] = [];
    let q = false;
    let start = true;
    for (let i = 0; i < r.body.length; i++) {
      const c = r.body[i] as string;
      if (start) firsts.push(c);
      start = false;
      if (c === '"') q = !q;
      else if (!q && (c === '\r' || c === '\n')) start = true;
    }
    expect(firsts.filter((c) => /[=+\-@]/.test(c))).toEqual([]);
    expect(r.body).not.toContain('\r');
    expect(r.body).toContain('"R1\n@SUM(1+1)"');
  }, 60_000);
});
