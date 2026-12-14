import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayFor } from '../src/modules/academics/application/academics.service.js';
import {
  approveConcession,
  rejectConcession,
} from '../src/modules/fees/application/concessions.service.js';
import {
  approveFeeRequest,
  rejectFeeRequest,
} from '../src/modules/fees/application/requests.service.js';
import { PASSWORD, seedTenant, type Tenant } from './fixtures.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let C: Tenant;
let adminC: string;
const ctx = (t: Tenant) => ({
  tenantId: t.institutionId,
  actorUserId: t.ownerUserId,
  campus: { campusId: t.campusId },
});
const inTx = <T>(t: Tenant, fn: Parameters<H['db']['withTenant']>[1]) =>
  h.db.withTenant(ctx(t), fn as never) as Promise<T>;
const uuid = () => crypto.randomUUID();
const raw = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, fn as never) as Promise<T>;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000' });
  C = await seedTenant(h.db, 'fees');
  adminC = (await h.login({ email: C.ownerEmail, password: PASSWORD })).cookie;
}, 180_000);
afterAll(async () => {
  await h?.close();
});

const daysAgo = async (n: number) => {
  const d = new Date(`${await inTx<string>(C, todayFor)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

type Rec = {
  vouchers: {
    id: string;
    voucherNo: number;
    title: string;
    amountMinor: number;
    grossMinor: number;
    paidMinor: number;
    balanceMinor: number;
    adjustmentsMinor: number;
  }[];
  adjustments: { voucherId: string; kind: string; amountMinor: number; reason: string }[];
  payments: { receiptNo: number; amountMinor: number; voucherId: string }[];
  totals: { billedMinor: number; paidMinor: number; dueMinor: number };
};
const record = (cookie: string, userId: string) =>
  h.ok<Rec>(h.call('GET', `/fees/students/${userId}`, cookie));
const net = async (cookie: string, userId: string, title: string) =>
  (await record(cookie, userId)).vouchers.find((v) => v.title.startsWith(title))?.amountMinor;

/** A voucher for one student; returns its id. */
async function voucher(cookie: string, userId: string, body: Record<string, unknown> = {}) {
  const title = `Fee ${uuid().slice(0, 8)}`;
  await h.ok(
    h.call('POST', '/fees/vouchers', cookie, {
      title,
      amountPkr: 1000,
      dueOn: '2099-12-31',
      studentUserIds: [userId],
      ...body,
    }),
    201,
  );
  const r = await record(cookie, userId);
  return r.vouchers.find((v) => v.title === (body.title ?? title)) as Rec['vouchers'][number];
}

describe('standing concessions and the sibling rule, worked by hand', () => {
  // Family F (one guardian): Ali (eldest), Sara, Omar. Zain is an only child.
  it('applies exactly what a person would calculate', async () => {
    const guardianEmail = `fam-${uuid().slice(0, 8)}@example.test`;
    const ali = await h.student(adminC, { guardianEmail });
    const sara = await h.student(adminC, { guardianEmail });
    const omar = await h.student(adminC, { guardianEmail });
    const zain = await h.student(adminC);
    const tuition = (
      await h.ok<{ id: string }>(
        h.call('POST', '/fees/heads', adminC, { name: 'Tuition', kind: 'monthly' }),
        201,
      )
    ).id;
    const transport = (
      await h.ok<{ id: string }>(
        h.call('POST', '/fees/heads', adminC, { name: 'Transport', kind: 'transport' }),
        201,
      )
    ).id;
    await h.ok(
      h.call('PUT', '/fees/sibling-rule', adminC, {
        enabled: true,
        secondBps: 1000,
        thirdBps: 2000,
        headId: tuition,
      }),
      204,
    );
    const mk = async (studentUserId: string, body: Record<string, unknown>) => {
      const r = await h.ok<{ id: string; status: string }>(
        h.call('POST', '/fees/concessions', adminC, {
          studentUserId,
          fromDate: '2026-01-01',
          reason: 'Merit',
          ...body,
        }),
        201,
      );
      expect(r.status).toBe('pending'); // waits for its approval
      await inTx(C, (tx) => approveConcession(tx, { userId: C.ownerUserId }, r.id));
      return r.id;
    };
    await mk(zain.userId, { kind: 'scholarship', bps: 2500 }); // 25% of every head
    await mk(sara.userId, {
      kind: 'concession',
      fixedMinor: 80_000,
      feeHeadId: tuition,
      toDate: '2026-06-30',
    }); // PKR 800 off tuition
    await mk(omar.userId, { kind: 'scholarship', bps: 10_000, toDate: '2026-02-28' }); // ended before the due date

    // A concession that is not yet approved changes nothing.
    const pending = await h.ok<{ id: string }>(
      h.call('POST', '/fees/concessions', adminC, {
        studentUserId: ali.userId,
        kind: 'discount',
        bps: 5000,
        fromDate: '2026-01-01',
        reason: 'Waiting',
      }),
      201,
    );

    const st = async (name: string, kind: string, pkr: number, head: string) =>
      (
        await h.ok<{ id: string }>(
          h.call('POST', '/finance/structures', adminC, {
            name,
            kind,
            amountMinor: pkr * 100,
            feeHeadId: head,
          }),
          201,
        )
      ).id;
    const sTuition = await st('Tuition', 'monthly', 10_000, tuition);
    const sTransport = await st('Transport', 'transport', 2_000, transport);
    for (const sid of [sTuition, sTransport]) {
      const g = await h.ok<{ created: number }>(
        h.call('POST', `/finance/structures/${sid}/generate`, adminC, {
          period: '2026-03',
          dueOn: '2026-03-10',
        }),
      );
      expect(g.created).toBe(4);
    }
    // Tuition PKR 10,000.00 = 1,000,000 paisa.
    //  Ali  : eldest, nothing                       -> 1,000,000
    //  Sara : 2nd child 10% = 100,000 + fixed 80,000 -> 820,000
    //  Omar : 3rd child 20% = 200,000; scholarship ended -> 800,000
    //  Zain : only child; 25% = 250,000              -> 750,000
    expect(await net(adminC, ali.userId, 'Tuition')).toBe(1_000_000);
    expect(await net(adminC, sara.userId, 'Tuition')).toBe(820_000);
    expect(await net(adminC, omar.userId, 'Tuition')).toBe(800_000);
    expect(await net(adminC, zain.userId, 'Tuition')).toBe(750_000);
    // Transport PKR 2,000.00 = 200,000 paisa: the sibling rule and Sara's concession are for tuition only.
    //  Zain's scholarship covers every head: 25% = 50,000 -> 150,000.
    for (const k of [ali, sara, omar])
      expect(await net(adminC, k.userId, 'Transport')).toBe(200_000);
    expect(await net(adminC, zain.userId, 'Transport')).toBe(150_000);

    const sRec = await record(adminC, sara.userId);
    const sAdj = sRec.adjustments.filter((a) =>
      sRec.vouchers.find((v) => v.id === a.voucherId)?.title.startsWith('Tuition'),
    );
    expect(sAdj.map((a) => [a.kind, a.amountMinor]).sort()).toEqual([
      ['concession', -80_000],
      ['sibling_discount', -100_000],
    ]);
    expect(sAdj.find((a) => a.kind === 'sibling_discount')?.reason).toBe(
      'Sibling discount: 2nd child, 10%',
    );

    // Generating again creates nothing and applies nothing twice.
    expect(
      (
        await h.ok<{ created: number }>(
          h.call('POST', `/finance/structures/${sTuition}/generate`, adminC, {
            period: '2026-03',
            dueOn: '2026-03-10',
          }),
        )
      ).created,
    ).toBe(0);
    expect(await net(adminC, sara.userId, 'Tuition')).toBe(820_000);

    // The pending concession never applied; once approved it applies to the NEXT generation only.
    await inTx(C, (tx) => approveConcession(tx, { userId: C.ownerUserId }, pending.id));
    await h.ok(
      h.call('POST', `/finance/structures/${sTuition}/generate`, adminC, {
        period: '2026-04',
        dueOn: '2026-04-10',
      }),
    );
    expect(await net(adminC, ali.userId, 'Tuition 2026-04')).toBe(500_000); // 50% off
    expect(await net(adminC, ali.userId, 'Tuition 2026-03')).toBe(1_000_000);
    // An ended concession stops applying to later vouchers.
    await h.ok(h.call('POST', `/fees/concessions/${pending.id}/end`, adminC), 204);
    await h.ok(
      h.call('POST', `/finance/structures/${sTuition}/generate`, adminC, {
        period: '2026-05',
        dueOn: '2026-05-10',
      }),
    );
    expect(await net(adminC, ali.userId, 'Tuition 2026-05')).toBe(1_000_000);
    // Never below zero: two 100% scholarships on one voucher take it to exactly zero, not under.
    await mk(ali.userId, { kind: 'scholarship', bps: 10_000 });
    await mk(ali.userId, { kind: 'discount', bps: 3000 });
    await h.ok(
      h.call('POST', `/finance/structures/${sTuition}/generate`, adminC, {
        period: '2026-06',
        dueOn: '2026-06-10',
      }),
    );
    expect(await net(adminC, ali.userId, 'Tuition 2026-06')).toBe(0);
  }, 120_000);

  it('rejects a concession that is both a percentage and a fixed amount, or ends before it starts', async () => {
    const k = await h.student(adminC);
    const body = {
      studentUserId: k.userId,
      kind: 'discount',
      fromDate: '2026-01-01',
      reason: 'x y z',
    };
    expect(
      (await h.call('POST', '/fees/concessions', adminC, { ...body, bps: 100, fixedMinor: 100 }))
        .statusCode,
    ).toBe(400);
    expect((await h.call('POST', '/fees/concessions', adminC, { ...body })).statusCode).toBe(400);
    expect(
      (
        await h.call('POST', '/fees/concessions', adminC, {
          ...body,
          bps: 100,
          toDate: '2025-12-31',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await h.call('POST', '/fees/concessions', adminC, { ...body, bps: 10_001 })).statusCode,
    ).toBe(400);
  });

  it('a rejected concession is final', async () => {
    const k = await h.student(adminC);
    const r = await h.ok<{ id: string }>(
      h.call('POST', '/fees/concessions', adminC, {
        studentUserId: k.userId,
        kind: 'discount',
        bps: 100,
        fromDate: '2026-01-01',
        reason: 'no way',
      }),
      201,
    );
    await inTx(C, (tx) => rejectConcession(tx, { userId: C.ownerUserId }, r.id));
    await expect(
      inTx(C, (tx) => approveConcession(tx, { userId: C.ownerUserId }, r.id)),
    ).rejects.toMatchObject({ code: 'FEE_REQUEST_NOT_PENDING' });
  });
});

describe('duplicate-payment guard and receipts', () => {
  it('a double-clicked payment (same key, in parallel) is one payment and one receipt', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId);
    const key = uuid();
    const pay = () =>
      h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
        amountPkr: 400,
        receivedOn: '2026-03-05',
        method: 'cash',
        idempotencyKey: key,
      });
    const [a, b] = await Promise.all([pay(), pay()]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json().id).toBe(b.json().id);
    expect(a.json().receiptNo).toBe(b.json().receiptNo);
    const rows = await raw<{ rows: { n: number }[] }>((tx) =>
      tx.execute(sql`select count(*)::int as n from fee_payments where voucher_id = ${v.id}`),
    );
    expect(rows.rows[0]?.n).toBe(1);
    const rc = await raw<{ rows: { n: number }[] }>((tx) =>
      tx.execute(sql`select count(*)::int as n from fee_receipts where idempotency_key = ${key}`),
    );
    expect(rc.rows[0]?.n).toBe(1);
    // The same key for a different amount is a client mistake, not a second payment.
    const clash = await h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
      amountPkr: 500,
      receivedOn: '2026-03-05',
      method: 'cash',
      idempotencyKey: key,
    });
    expect(clash.statusCode).toBe(409);
    // Without a key, two partial payments both go through (as before).
    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
        amountPkr: 100,
        receivedOn: '2026-03-05',
        method: 'cash',
      }),
      201,
    );
    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
        amountPkr: 100,
        receivedOn: '2026-03-05',
        method: 'cash',
      }),
      201,
    );
    const r = await record(adminC, k.userId);
    expect(r.vouchers[0]?.paidMinor).toBe(60_000);
  });

  it('numbers receipts one after another with no gaps, and refuses an overpayment', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId);
    const nos: number[] = [];
    for (const amt of [100, 200, 300]) {
      const r = await h.ok<{ receiptNo: number }>(
        h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
          amountPkr: amt,
          receivedOn: '2026-03-05',
          method: 'cash',
        }),
        201,
      );
      nos.push(r.receiptNo);
    }
    expect(nos[1]).toBe((nos[0] as number) + 1);
    expect(nos[2]).toBe((nos[0] as number) + 2);
    const over = await h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
      amountPkr: 401,
      receivedOn: '2026-03-05',
      method: 'cash',
    });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('FEE_OVERPAYMENT');
  });

  it('Collect for student spreads one amount over the oldest vouchers under one receipt', async () => {
    const k = await h.student(adminC);
    const mk = (title: string, pkr: number, dueOn: string) =>
      h.ok(
        h.call('POST', '/fees/vouchers', adminC, {
          title,
          amountPkr: pkr,
          dueOn,
          studentUserIds: [k.userId],
        }),
        201,
      );
    await mk('March', 3000, '2099-03-10');
    await mk('January', 2000, '2099-01-10');
    await mk('February', 1000, '2099-02-10');
    // PKR 4,500: January 2,000 + February 1,000 + 1,500 of March.
    const preview = await h.ok<{
      owedMinor: number;
      allocations: { title: string; amountMinor: number; balanceAfterMinor: number }[];
    }>(
      h.call('POST', `/fees/students/${k.userId}/collect/preview`, adminC, {
        amountMinor: 450_000,
      }),
    );
    expect(preview.owedMinor).toBe(600_000);
    expect(preview.allocations.map((a) => [a.title, a.amountMinor, a.balanceAfterMinor])).toEqual([
      ['January', 200_000, 0],
      ['February', 100_000, 0],
      ['March', 150_000, 150_000],
    ]);
    const key = uuid();
    const body = {
      amountMinor: 450_000,
      receivedOn: '2026-03-05',
      method: 'bank_transfer',
      reference: 'IBFT 1',
      idempotencyKey: key,
    };
    const [a, b] = await Promise.all([
      h.call('POST', `/fees/students/${k.userId}/collect`, adminC, body),
      h.call('POST', `/fees/students/${k.userId}/collect`, adminC, body),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json().receiptNo).toBe(b.json().receiptNo);
    const r = await record(adminC, k.userId);
    expect(r.payments.length).toBe(3); // not 6
    expect(new Set(r.payments.map((p) => p.receiptNo)).size).toBe(1);
    expect(r.totals.paidMinor).toBe(450_000);
    expect(r.totals.dueMinor).toBe(150_000);
    // More than everything owed is refused (no advance credit).
    const over = await h.call('POST', `/fees/students/${k.userId}/collect`, adminC, {
      amountMinor: 150_001,
      receivedOn: '2026-03-05',
      method: 'cash',
    });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('FEE_OVERPAYMENT');
    // Receipt with its three lines.
    const rc = await h.ok<{
      totalMinor: number;
      lines: { voucherNo: number; amountMinor: number }[];
      student: { name: string };
    }>(h.call('GET', `/fees/receipts/${a.json().receiptNo}`, adminC));
    expect(rc.totalMinor).toBe(450_000);
    expect(rc.lines.map((l) => l.amountMinor).sort((x, y) => x - y)).toEqual([
      100_000, 150_000, 200_000,
    ]);
    const pdf = await h.call('GET', `/fees/receipts/${a.json().receiptNo}/pdf`, adminC);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('the receipt table is append-only', async () => {
    await expect(
      raw((tx) => tx.execute(sql`update fee_receipts set total_minor = 1`)),
    ).rejects.toThrow();
    await expect(raw((tx) => tx.execute(sql`delete from fee_receipts`))).rejects.toThrow();
  });
});

describe('receipts for Basic-plan organizations (regression)', () => {
  it('opens a receipt without the finance plan feature, as staff and as the family', async () => {
    const B = await seedTenant(h.db, 'basicfees', { plan: 'basic' });
    const admin = (await h.login({ email: B.ownerEmail, password: PASSWORD })).cookie;
    // The old gated route really is refused for this plan, so the fix is the route, not the test setup.
    expect((await h.call('GET', '/finance/overview', admin)).statusCode).toBe(403);
    const guardianEmail = `g-${uuid().slice(0, 8)}@example.test`;
    const k = await h.student(admin, { guardianEmail });
    await h.ok(
      h.call('POST', '/fees/vouchers', admin, {
        title: 'Basic fee',
        amountPkr: 500,
        dueOn: '2099-01-01',
        studentUserIds: [k.userId],
      }),
      201,
    );
    const v = (await h.ok<Rec>(h.call('GET', `/fees/students/${k.userId}`, admin)))
      .vouchers[0] as Rec['vouchers'][number];
    const paid = await h.ok<{ id: string; receiptNo: number }>(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, admin, {
        amountPkr: 200,
        receivedOn: '2026-03-05',
        method: 'cash',
      }),
      201,
    );
    const legacy = await h.call('GET', `/finance/receipts/${paid.id}`, admin);
    expect(legacy.statusCode, legacy.body).toBe(200);
    expect(legacy.json().receiptNo).toBe(paid.receiptNo);
    expect((await h.call('GET', `/fees/receipts/${paid.receiptNo}`, admin)).statusCode).toBe(200);
    expect((await h.call('GET', `/fees/receipts/${paid.receiptNo}/pdf`, admin)).statusCode).toBe(
      200,
    );
    const parent = await h.signIn({ email: guardianEmail }, k.guardianTemp as string);
    const mine = await h.ok<{ receiptNo: number }[]>(h.call('GET', '/me/receipts', parent));
    expect(mine.map((r) => r.receiptNo)).toEqual([paid.receiptNo]);
    const pay = await h.ok<{ receiptNo: number }[]>(
      h.call('GET', `/me/fees/${v.id}/payments`, parent),
    );
    expect(pay.map((p) => p.receiptNo)).toEqual([paid.receiptNo]);
    expect((await h.call('GET', `/me/receipts/${paid.receiptNo}/pdf`, parent)).statusCode).toBe(
      200,
    );
  }, 60_000);
});

describe('refunds', () => {
  it('cannot exist without an approved request; the balance becomes gross + adjustments - payments + refunds', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId, { amountPkr: 3000 });
    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
        amountPkr: 3000,
        receivedOn: '2026-03-05',
        method: 'cash',
      }),
      201,
    );
    const ask = (amountMinor: number, extra: Record<string, unknown> = {}) =>
      h.call('POST', `/fees/vouchers/${v.id}/refunds`, adminC, {
        amountMinor,
        method: 'cash',
        reason: 'Withdrew',
        refundedOn: '2026-03-06',
        ...extra,
      });
    expect((await ask(300_001)).statusCode).toBe(409); // more than was received
    const first = await h.ok<{ id: string; status: string }>(ask(100_000), 201);
    expect(first.status).toBe('pending');
    // Two pending requests together may not promise more than was received.
    expect((await ask(200_001)).statusCode).toBe(409);
    const count = () =>
      raw<{ rows: { n: number }[] }>((tx) =>
        tx.execute(sql`select count(*)::int as n from fee_refunds where voucher_id = ${v.id}`),
      );
    expect((await count()).rows[0]?.n).toBe(0);
    expect((await record(adminC, k.userId)).vouchers[0]?.balanceMinor).toBe(0);
    // The database itself refuses a refund row with no approved request behind it.
    await expect(
      inTx(C, (tx) =>
        tx.execute(sql`insert into fee_refunds (institution_id, campus_id, voucher_id, request_id, amount_minor, method, reason, refunded_on, recorded_by)
        select institution_id, campus_id, voucher_id, id, amount_minor, 'cash', 'x', now()::date, requested_by from fee_requests where id = ${first.id}`),
      ),
    ).rejects.toMatchObject({
      cause: { message: expect.stringMatching(/approved refund request/) },
    });
    // Approval writes the refund in its own transaction.
    await inTx(C, (tx) =>
      approveFeeRequest(tx, { institutionId: C.institutionId, userId: C.ownerUserId }, first.id),
    );
    expect((await count()).rows[0]?.n).toBe(1);
    const after = (await record(adminC, k.userId)).vouchers[0];
    expect(after?.balanceMinor).toBe(100_000); // 3,000 - 3,000 + 1,000
    expect(after?.paidMinor).toBe(200_000);
    // Deciding twice is refused: nothing is approved, rejected or refunded again.
    await expect(
      inTx(C, (tx) =>
        approveFeeRequest(tx, { institutionId: C.institutionId, userId: C.ownerUserId }, first.id),
      ),
    ).rejects.toMatchObject({ code: 'FEE_REQUEST_NOT_PENDING' });
    await expect(
      inTx(C, (tx) =>
        rejectFeeRequest(tx, { institutionId: C.institutionId, userId: C.ownerUserId }, first.id),
      ),
    ).rejects.toMatchObject({ code: 'FEE_REQUEST_NOT_PENDING' });
    expect((await count()).rows[0]?.n).toBe(1);
    // A rejected request writes nothing and cannot be approved later.
    const second = await h.ok<{ id: string }>(ask(50_000), 201);
    await inTx(C, (tx) =>
      rejectFeeRequest(
        tx,
        { institutionId: C.institutionId, userId: C.ownerUserId },
        second.id,
        'No',
      ),
    );
    await expect(
      inTx(C, (tx) =>
        approveFeeRequest(tx, { institutionId: C.institutionId, userId: C.ownerUserId }, second.id),
      ),
    ).rejects.toMatchObject({ code: 'FEE_REQUEST_NOT_PENDING' });
    expect((await count()).rows[0]?.n).toBe(1);
    // A pending request can be withdrawn; a decided one cannot.
    const third = await h.ok<{ id: string }>(ask(50_000), 201);
    await h.ok(h.call('POST', `/fees/requests/${third.id}/cancel`, adminC), 204);
    expect((await h.call('POST', `/fees/requests/${third.id}/cancel`, adminC)).statusCode).toBe(
      409,
    );
    const list = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/fees/requests?kind=refund', adminC),
    );
    expect(
      list
        .filter((r) => [first.id, second.id, third.id].includes(r.id))
        .map((r) => r.status)
        .sort(),
    ).toEqual(['approved', 'cancelled', 'rejected']);
    // The refund record is append-only.
    await expect(
      raw((tx) => tx.execute(sql`update fee_refunds set amount_minor = 1`)),
    ).rejects.toThrow();
    await expect(raw((tx) => tx.execute(sql`delete from fee_refunds`))).rejects.toThrow();
    // A paid voucher cannot be reduced below what was received, but can once the refund is out (3,000 - 2,000 received).
    const adj = (amountMinor: number) =>
      h.call('POST', `/finance/vouchers/${v.id}/adjustments`, adminC, {
        kind: 'waiver',
        amountMinor,
        reason: 'Fee waived',
      });
    expect((await adj(100_001)).statusCode).toBe(409);
    expect((await adj(100_000)).statusCode).toBe(201);
    expect((await record(adminC, k.userId)).vouchers[0]?.balanceMinor).toBe(0);
    // A voucher with a refund cannot be deleted.
    expect((await h.call('DELETE', `/fees/vouchers/${v.id}`, adminC)).statusCode).toBe(409);
  }, 60_000);

  it('the same refund request sent twice with one key is one request', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId);
    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
        amountPkr: 1000,
        receivedOn: '2026-03-05',
        method: 'cash',
      }),
      201,
    );
    const key = uuid();
    const send = () =>
      h.call('POST', `/fees/vouchers/${v.id}/refunds`, adminC, {
        amountMinor: 70_000,
        method: 'cash',
        reason: 'Twice',
        refundedOn: '2026-03-06',
        idempotencyKey: key,
      });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json().id).toBe(b.json().id);
    const list = await h.ok<{ voucherId: string }[]>(
      h.call('GET', '/fees/requests?kind=refund&status=pending', adminC),
    );
    expect(list.filter((r) => r.voucherId === v.id).length).toBe(1);
  });
});

describe('large adjustments', () => {
  it('apply at once by default; above the threshold they wait for approval', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId, { amountPkr: 10_000 });
    const adj = (amountMinor: number) =>
      h.ok<{ id: string; status: string; netMinor: number | null }>(
        h.call('POST', `/finance/vouchers/${v.id}/adjustments`, adminC, {
          kind: 'discount',
          amountMinor,
          reason: 'Goodwill',
        }),
        201,
      );
    expect((await adj(100_000)).status).toBe('applied'); // no threshold: today's behaviour
    await h.ok(
      h.call('PUT', '/fees/adjustment-threshold', adminC, { thresholdMinor: 200_000 }),
      204,
    );
    expect((await adj(199_999)).status).toBe('applied');
    const big = await adj(200_000);
    expect(big.status).toBe('pending_approval');
    expect((await record(adminC, k.userId)).vouchers[0]?.amountMinor).toBe(
      1_000_000 - 100_000 - 199_999,
    );
    await inTx(C, (tx) =>
      approveFeeRequest(tx, { institutionId: C.institutionId, userId: C.ownerUserId }, big.id),
    );
    expect((await record(adminC, k.userId)).vouchers[0]?.amountMinor).toBe(
      1_000_000 - 100_000 - 199_999 - 200_000,
    );
    // A charge is never held back, whatever its size.
    const late = await h.ok<{ status: string }>(
      h.call('POST', `/finance/vouchers/${v.id}/adjustments`, adminC, {
        kind: 'custom',
        amountMinor: 900_000,
        reason: 'Extra service',
      }),
      201,
    );
    expect(late.status).toBe('applied');
    await h.ok(h.call('PUT', '/fees/adjustment-threshold', adminC, { thresholdMinor: null }), 204);
  });

  it('an adjustment sent twice with one key is applied once', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId, { amountPkr: 1000 });
    const key = uuid();
    const send = () =>
      h.call('POST', `/finance/vouchers/${v.id}/adjustments`, adminC, {
        kind: 'waiver',
        amountMinor: 10_000,
        reason: 'Double',
        idempotencyKey: key,
      });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json().id).toBe(b.json().id);
    expect((await record(adminC, k.userId)).vouchers[0]?.amountMinor).toBe(90_000);
  });
});

describe('installments', () => {
  it('moves the balance into numbered installment vouchers without counting anything twice', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId, {
      amountPkr: 10_000,
      lateFee: { mode: 'once', amountPkr: 100 },
    });
    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, adminC, {
        amountPkr: 2500,
        receivedOn: '2026-03-05',
        method: 'cash',
      }),
      201,
    );
    // 10,000 - 2,500 = 7,500 left, in 3: 2,500 each.
    const dates = ['2099-02-01', '2099-03-01', '2099-04-01'];
    expect(
      (
        await h.call('POST', `/fees/vouchers/${v.id}/installments`, adminC, {
          dueDates: ['2099-03-01', '2099-02-01'],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('POST', `/fees/vouchers/${v.id}/installments`, adminC, {
          dueDates: dates,
          amountsMinor: [250_000, 250_000, 250_001],
        })
      ).statusCode,
    ).toBe(400);
    const key = uuid();
    const split = () =>
      h.call('POST', `/fees/vouchers/${v.id}/installments`, adminC, {
        dueDates: dates,
        idempotencyKey: key,
      });
    const [a, b] = await Promise.all([split(), split()]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    const made = a.json().installments as {
      id: string;
      voucherNo: number;
      amountMinor: number;
      dueOn: string;
    }[];
    expect(made.map((x) => x.amountMinor)).toEqual([250_000, 250_000, 250_000]);
    expect(new Set(made.map((x) => x.voucherNo)).size).toBe(3);
    expect(b.json().installments.map((x: { id: string }) => x.id)).toEqual(made.map((x) => x.id));
    const r = await record(adminC, k.userId);
    expect(r.vouchers.length).toBe(4); // the parent and exactly three installments
    const parent = r.vouchers.find((x) => x.id === v.id);
    expect(parent?.balanceMinor).toBe(0);
    expect(parent?.paidMinor).toBe(250_000);
    expect(r.totals.dueMinor).toBe(750_000); // what the family owes is unchanged
    const kid = await h.ok<{
      installment: { no: number; of: number };
      lateFee: { mode: string } | null;
    }>(h.call('GET', `/fees/vouchers/${made[1]?.id}`, adminC));
    expect(kid.installment).toEqual({ no: 2, of: 3 });
    expect(kid.lateFee?.mode).toBe('once'); // each installment carries the late-fee rule
    // Split again is refused, so is splitting an installment; installments cannot be deleted.
    expect(
      (await h.call('POST', `/fees/vouchers/${v.id}/installments`, adminC, { dueDates: dates }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await h.call('POST', `/fees/vouchers/${made[0]?.id}/installments`, adminC, {
          dueDates: dates,
        })
      ).statusCode,
    ).toBe(409);
    expect((await h.call('DELETE', `/fees/vouchers/${made[0]?.id}`, adminC)).statusCode).toBe(409);
    // Each installment is paid on its own.
    await h.ok(
      h.call('POST', `/fees/vouchers/${made[0]?.id}/payments`, adminC, {
        amountPkr: 2500,
        receivedOn: '2026-03-05',
        method: 'cash',
      }),
      201,
    );
    expect((await record(adminC, k.userId)).totals.dueMinor).toBe(500_000);
  }, 60_000);

  it('uneven balances: the first installments take the odd paisa', async () => {
    const k = await h.student(adminC);
    const v = await voucher(adminC, k.userId, { amountPkr: 1000 });
    await h.ok(
      h.call('POST', `/finance/vouchers/${v.id}/adjustments`, adminC, {
        kind: 'custom',
        amountMinor: 1,
        reason: 'one paisa',
      }),
      201,
    );
    const r = await h.ok<{ installments: { amountMinor: number }[] }>(
      h.call('POST', `/fees/vouchers/${v.id}/installments`, adminC, {
        dueDates: ['2099-01-01', '2099-02-01'],
      }),
      201,
    );
    expect(r.installments.map((x) => x.amountMinor)).toEqual([50_001, 50_000]);
  });
});

describe('fee heads', () => {
  it('rejects a duplicate name in any letter case, archives instead of deleting', async () => {
    const a = await h.ok<{ id: string }>(
      h.call('POST', '/fees/heads', adminC, { name: 'Lab Fee' }),
      201,
    );
    const dup = await h.call('POST', '/fees/heads', adminC, { name: 'lab fee' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('FEE_HEAD_NAME_TAKEN');
    await h.ok(h.call('PATCH', `/fees/heads/${a.id}`, adminC, { active: false }), 204);
    const list = await h.ok<{ id: string; active: boolean }[]>(
      h.call('GET', '/fees/heads', adminC),
    );
    expect(list.find((x) => x.id === a.id)?.active).toBe(false);
    expect((await h.call('POST', '/fees/heads', adminC, { name: 'x' })).statusCode).toBe(400);
  });
});
