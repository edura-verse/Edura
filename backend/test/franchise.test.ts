import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, uniq } from './harness.js';
import { asPlatform, buildInstitute, type Inst, ownerIn, voucher } from './head-office-world.js';

// Franchise billing (D6). Fixture for the franchised institute (November 2026, a finished month):
// collected 20000 + 33333 = 53333; 2 students. Terms: 10.00% royalty + PKR 50.00 per student.
//   royalty  = 53333 x 1000 / 10000 = 5333.3 -> 5333
//   students = 2 x 5000            = 10000
//   total    = 15333
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let I2: Inst;
let agreement: string;
let invoice: string;
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
const asSuperAdmin = <T>(fn: Parameters<H['db']['withTenant']>[1]) =>
  h.db.withTenant(
    { tenantId: h.A.institutionId, actorUserId: h.A.ownerUserId, campus: { orgLevel: true } },
    fn as never,
  ) as Promise<T>;

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  const second = (
    await h.ok<{ institutionId: string }>(
      h.call('POST', '/org/institutes', h.adminA, {
        name: 'Franchise Branch',
        code: `fb-${uniq()}`,
        type: 'school',
      }),
      201,
    )
  ).institutionId;
  await asPlatform(h, (tx) =>
    tx.execute(sql`update roles set requires_mfa = false where institution_id = ${second}`),
  );
  I2 = await buildInstitute(h, second, await ownerIn(h, second), 2);
  await asPlatform(h, (tx) =>
    tx.execute(
      sql`update students set created_at = '2026-10-01T00:00:00Z' where institution_id = ${second}`,
    ),
  );
  await voucher(h, I2, 0, 20000, '2026-11-05', [[20000, '2026-11-10']]);
  await voucher(h, I2, 1, 40000, '2026-11-06', [[33333, '2026-11-20']]);
  // A payment outside the month is not part of the invoice.
  await voucher(h, I2, 0, 7000, '2026-12-05', [[7000, '2026-12-06']]);
}, 300_000);
afterAll(async () => {
  await h.close();
});

describe('franchise agreements', () => {
  it('needs a rate, belongs to one institute of the organization, one active at a time', async () => {
    const body = {
      institutionId: I2.id,
      royaltyBps: 1000,
      perStudentMinor: 5000,
      billingDay: 5,
      startsOn: '2026-10-01',
    };
    expect(
      (
        await h.call('POST', '/org/franchise/agreements', h.adminA, {
          ...body,
          royaltyBps: 0,
          perStudentMinor: 0,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await h.call('POST', '/org/franchise/agreements', h.adminA, { ...body, royaltyBps: 10001 }))
        .statusCode,
    ).toBe(400);
    expect(
      (await h.call('POST', '/org/franchise/agreements', h.adminA, { ...body, billingDay: 31 }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('POST', '/org/franchise/agreements', h.adminA, {
          ...body,
          institutionId: h.B.institutionId,
        })
      ).statusCode,
    ).toBe(404);
    agreement = (
      await h.ok<{ id: string }>(h.call('POST', '/org/franchise/agreements', h.adminA, body), 201)
    ).id;
    expect((await h.call('POST', '/org/franchise/agreements', h.adminA, body)).statusCode).toBe(
      409,
    );
    const list = await h.ok<{ agreements: { id: string; royaltyBps: number }[] }>(
      h.call('GET', '/org/franchise/agreements', h.adminA),
    );
    expect(list.agreements).toHaveLength(1);
  });
});

describe('franchise invoices', () => {
  it('previews from real collections: only the month, rounded once', async () => {
    const p = await h.ok<Record<string, number | string>>(
      h.call('GET', `/org/franchise/preview?agreementId=${agreement}&period=2026-11`, h.adminA),
    );
    expect(p).toMatchObject({
      collectedMinor: 53333,
      activeStudents: 2,
      royaltyMinor: 5333,
      studentFeeMinor: 10000,
      totalMinor: 15333,
      dueOn: '2026-12-05',
    });
  });

  it('bills only a month that has ended, and one inside the agreement', async () => {
    const now = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 7);
    expect(
      (
        await h.call('POST', '/org/franchise/invoices', h.adminA, {
          agreementId: agreement,
          period: now,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('POST', '/org/franchise/invoices', h.adminA, {
          agreementId: agreement,
          period: '2026-09',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('POST', '/org/franchise/invoices', h.adminA, {
          agreementId: agreement,
          period: '2026-13',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('two requests at once make one invoice', async () => {
    const [a, b] = await Promise.all(
      [1, 2].map(() =>
        h.call('POST', '/org/franchise/invoices', h.adminA, {
          agreementId: agreement,
          period: '2026-11',
        }),
      ),
    );
    expect([a?.statusCode, b?.statusCode].sort()).toEqual([201, 409]);
    expect([a, b].map((r) => code(r as never)).filter(Boolean)).toEqual([
      'FRANCHISE_INVOICE_EXISTS',
    ]);
    const list = await h.ok<{
      invoices: {
        id: string;
        invoiceNo: string;
        totalMinor: number;
        status: string;
        owedMinor: number;
      }[];
    }>(h.call('GET', '/org/franchise/invoices', h.adminA));
    expect(list.invoices).toHaveLength(1);
    expect(list.invoices[0]).toMatchObject({
      invoiceNo: 'FR-202611-001',
      totalMinor: 15333,
      status: 'open',
      owedMinor: 15333,
    });
    invoice = list.invoices[0]?.id as string;
  });

  it('payments add up, never past what is owed, and a repeat with the same key is one payment', async () => {
    const pay = (amountMinor: number, extra: Record<string, unknown> = {}) =>
      h.call('POST', `/org/franchise/invoices/${invoice}/payments`, h.adminA, {
        amountMinor,
        receivedOn: '2026-12-08',
        method: 'bank_transfer',
        ...extra,
      });
    const key = randomUUID();
    const first = await h.ok<{ id: string; repeated: boolean }>(
      pay(5000, { idempotencyKey: key }),
      201,
    );
    const again = await h.ok<{ id: string; repeated: boolean }>(
      pay(5000, { idempotencyKey: key }),
      201,
    );
    expect(again).toMatchObject({ id: first.id, repeated: true });
    let inv = await h.ok<{ paidMinor: number; owedMinor: number; status: string }>(
      h.call('GET', `/org/franchise/invoices/${invoice}`, h.adminA),
    );
    expect(inv).toMatchObject({ paidMinor: 5000, owedMinor: 10333, status: 'part_paid' });
    // 10333 is left: two payments of 6000 at once: exactly one fits.
    const both = await Promise.all([pay(6000), pay(6000)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(both.map((r) => code(r)).filter(Boolean)).toEqual(['FRANCHISE_OVERPAYMENT']);
    expect((await pay(4334)).statusCode).toBe(409);
    expect((await pay(4333)).statusCode).toBe(201);
    inv = await h.ok(h.call('GET', `/org/franchise/invoices/${invoice}`, h.adminA));
    expect(inv).toMatchObject({ paidMinor: 15333, owedMinor: 0, status: 'paid' });
    expect((await pay(1)).statusCode).toBe(409);
    expect((await pay(0)).statusCode).toBe(400);
    expect((await pay(-5)).statusCode).toBe(400);
  });

  it('a credit may not owe less than was paid; a charge raises what is owed', async () => {
    const adj = (amountMinor: number, reason = 'goodwill') =>
      h.call('POST', `/org/franchise/invoices/${invoice}/adjustments`, h.adminA, {
        amountMinor,
        reason,
      });
    expect((await adj(-1)).statusCode).toBe(409); // fully paid already
    expect((await adj(0)).statusCode).toBe(400);
    expect((await adj(500, '')).statusCode).toBe(400);
    expect((await adj(700, 'late fee')).statusCode).toBe(201);
    const inv = await h.ok<{
      adjustmentsMinor: number;
      owedMinor: number;
      status: string;
      adjustments: unknown[];
    }>(h.call('GET', `/org/franchise/invoices/${invoice}`, h.adminA));
    expect(inv).toMatchObject({ adjustmentsMinor: 700, owedMinor: 700, status: 'part_paid' });
    expect(inv.adjustments).toHaveLength(1);
    expect((await adj(-700, 'reversed')).statusCode).toBe(201);
  });

  it('an invoice with payments cannot be voided; an unpaid one can, and the month is billed again', async () => {
    const v = await h.call('POST', `/org/franchise/invoices/${invoice}/void`, h.adminA, {
      reason: 'mistake',
    });
    expect(v.statusCode).toBe(409);
    expect(code(v)).toBe('FRANCHISE_HAS_PAYMENTS');
    // A second franchise to void: end the first agreement, bill a fresh one for October.
    await h.ok(
      h.call('PUT', `/org/franchise/agreements/${agreement}`, h.adminA, { active: false }),
      204,
    );
    const g2 = (
      await h.ok<{ id: string }>(
        h.call('POST', '/org/franchise/agreements', h.adminA, {
          institutionId: I2.id,
          royaltyBps: 0,
          perStudentMinor: 2500,
          billingDay: 1,
          startsOn: '2026-10-01',
        }),
        201,
      )
    ).id;
    const inv = await h.ok<{ id: string }>(
      h.call('POST', '/org/franchise/invoices', h.adminA, { agreementId: g2, period: '2026-10' }),
      201,
    );
    await h.ok(
      h.call('POST', `/org/franchise/invoices/${inv.id}/void`, h.adminA, { reason: 'wrong terms' }),
      204,
    );
    const gone = await h.call('POST', `/org/franchise/invoices/${inv.id}/payments`, h.adminA, {
      amountMinor: 100,
      receivedOn: '2026-12-08',
      method: 'cash',
    });
    expect(code(gone)).toBe('FRANCHISE_INVOICE_VOID');
    expect(
      (
        await h.call('POST', `/org/franchise/invoices/${inv.id}/void`, h.adminA, {
          reason: 'again',
        })
      ).statusCode,
    ).toBe(409);
    await h.ok(
      h.call('POST', '/org/franchise/invoices', h.adminA, { agreementId: g2, period: '2026-10' }),
      201,
    );
    const all = await h.ok<{
      invoices: { status: string }[];
      totals: { invoiced: number; paid: number };
    }>(h.call('GET', '/org/franchise/invoices', h.adminA));
    expect(all.invoices.map((i) => i.status).sort()).toEqual(['open', 'paid', 'void']);
    // Voided invoices are not in the totals: 15333 + 700 - 700 and the new October invoice (2 x 2500 = 5000).
    expect(all.totals.invoiced).toBe(15333 + 5000);
  });

  it('money history is append-only, even for the application role', async () => {
    await expect(
      asSuperAdmin((tx) => tx.execute(sql`update franchise_payments set amount_minor = 1`)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      asSuperAdmin((tx) => tx.execute(sql`delete from franchise_payments`)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      asSuperAdmin((tx) => tx.execute(sql`update franchise_adjustments set amount_minor = 1`)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      asSuperAdmin((tx) => tx.execute(sql`update franchise_invoices set total_minor = 1`)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      asSuperAdmin((tx) => tx.execute(sql`delete from franchise_invoices`)),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('the statement report lists what was billed, paid and still owed', async () => {
    const r = await h.ok<{ rows: (string | number)[][]; totals: (string | number | null)[] }>(
      h.call('GET', '/reports/franchise-statement', h.adminA),
    );
    expect(r.rows.map((x) => x[8]).sort()).toEqual(['Open', 'Paid', 'Void']);
    const paid = r.rows.find((x) => x[0] === 'FR-202611-001');
    expect(paid?.slice(4, 8)).toEqual([15333, 0, 15333, 0]); // +700 and -700 net to nothing
  });
});

describe('franchise: other organizations and ordinary users', () => {
  it('another organization cannot see, pay or void our invoices', async () => {
    expect((await h.call('GET', `/org/franchise/invoices/${invoice}`, h.adminB)).statusCode).toBe(
      404,
    );
    expect(
      (
        await h.call('POST', `/org/franchise/invoices/${invoice}/payments`, h.adminB, {
          amountMinor: 1,
          receivedOn: '2026-12-08',
          method: 'cash',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await h.call('POST', `/org/franchise/invoices/${invoice}/void`, h.adminB, { reason: 'x' }))
        .statusCode,
    ).toBe(404);
    expect(
      (await h.call('PUT', `/org/franchise/agreements/${agreement}`, h.adminB, { active: true }))
        .statusCode,
    ).toBe(404);
    expect(
      await h.ok<{ invoices: unknown[] }>(h.call('GET', '/org/franchise/invoices', h.adminB)),
    ).toMatchObject({ invoices: [] });
    expect(
      (
        await h.call(
          'GET',
          `/org/franchise/preview?agreementId=${agreement}&period=2026-11`,
          h.adminB,
        )
      ).statusCode,
    ).toBe(404);
  });

  it('a teacher or an institute administrator cannot reach franchise billing', async () => {
    const t = await h.teacher(h.adminA);
    expect((await h.call('GET', '/org/franchise/invoices', t.cookie)).statusCode).toBe(403);
    expect(
      (
        await h.call('POST', '/org/franchise/invoices', t.cookie, {
          agreementId: agreement,
          period: '2026-11',
        })
      ).statusCode,
    ).toBe(403);
    // The institute's own administrator (not a Super Admin) holds no org:reports.
    const email = `ia-${uniq()}@example.test`;
    const ia = await h.ok<{ tempPassword: string }>(
      h.call('POST', `/org/institutes/${I2.id}/admins`, h.adminA, { name: 'Branch Admin', email }),
      201,
    );
    await asPlatform(h, (tx) =>
      tx.execute(sql`update roles set requires_mfa = false where institution_id = ${I2.id}`),
    );
    const cookie = await h.signIn({ email }, ia.tempPassword);
    expect((await h.call('GET', '/org/franchise/invoices', cookie)).statusCode).toBe(403);
    expect((await h.call('GET', '/org/dashboard', cookie)).statusCode).toBe(403);
  });
});
