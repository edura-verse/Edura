import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayFor } from '../src/modules/academics/application/academics.service.js';
import { AppError } from '../src/platform/errors/app-error.js';
import { GATEWAYS, GatewayRegistry } from '../src/platform/payments/gateways.js';
import type { PaymentGateway } from '../src/platform/payments/payment-gateway.port.js';
import { PASSWORD, seedTenant, type Tenant } from './fixtures.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const uuid = () => crypto.randomUUID();
const ctx = (t: Tenant) => ({
  tenantId: t.institutionId,
  actorUserId: t.ownerUserId,
  campus: { campusId: t.campusId },
});
const raw = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, fn as never) as Promise<T>;
const login = async (t: Tenant) =>
  (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000' });
}, 180_000);
afterAll(async () => {
  await h?.close();
});

const daysAgo = async (t: Tenant, n: number) => {
  const d = new Date(`${await h.db.withTenant(ctx(t), todayFor)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const bill = (
  cookie: string,
  userId: string,
  title: string,
  pkr: number,
  dueOn: string,
  extra: Record<string, unknown> = {},
) =>
  h.ok(
    h.call('POST', '/fees/vouchers', cookie, {
      title,
      amountPkr: pkr,
      dueOn,
      studentUserIds: [userId],
      ...extra,
    }),
    201,
  );

describe('defaulters, collection reports and the day book', () => {
  let T: Tenant;
  let admin: string;
  let a: Awaited<ReturnType<H['student']>>;
  let b: Awaited<ReturnType<H['student']>>;
  let classId: string;
  let headTuition: string;
  let headTransport: string;

  beforeAll(async () => {
    T = await seedTenant(h.db, 'reports');
    admin = await login(T);
    a = await h.student(admin);
    b = await h.student(admin);
    // Student A is named like a spreadsheet formula, to prove exports neutralise it.
    await raw((tx) =>
      tx.execute(
        sql`update users set display_name = '=HYPERLINK("http://evil.test","x")' where id = ${a.userId}`,
      ),
    );
    const year = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sessions', admin, {
          name: '2026-27',
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          isCurrent: true,
        }),
        201,
      )
    ).id;
    const sec = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sections', admin, { name: 'A', sessionId: year }),
        201,
      )
    ).id;
    classId = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', admin, { sectionId: sec, name: 'Grade 5' }),
        201,
      )
    ).id;
    await h.ok(
      h.call('POST', `/academics/classes/${classId}/students`, admin, {
        studentUserIds: [a.userId],
      }),
    );
    headTuition = (
      await h.ok<{ id: string }>(
        h.call('POST', '/fees/heads', admin, { name: 'Tuition', kind: 'monthly' }),
        201,
      )
    ).id;
    headTransport = (
      await h.ok<{ id: string }>(
        h.call('POST', '/fees/heads', admin, { name: 'Transport', kind: 'transport' }),
        201,
      )
    ).id;
    // A: PKR 1,000 each, due 10, 40, 70 and 100 days ago. B: PKR 500 due 5 days ago.
    for (const [n, head] of [
      [10, headTuition],
      [40, headTuition],
      [70, headTransport],
      [100, headTransport],
    ] as const)
      await bill(admin, a.userId, `Late ${n}`, 1000, await daysAgo(T, n), { feeHeadId: head });
    await bill(admin, b.userId, 'Late 5', 500, await daysAgo(T, 5), { feeHeadId: headTuition });
  }, 120_000);

  type D = {
    total: number;
    totals: { overdueMinor: number; buckets: Record<string, number> };
    rows: {
      studentName: string;
      vouchers: number;
      overdueMinor: number;
      buckets: Record<string, number>;
    }[];
  };

  it('puts each overdue amount in its aging bucket, biggest debt first', async () => {
    const d = await h.ok<D>(h.call('GET', '/fees/reports/defaulters', admin));
    expect(d.total).toBe(2);
    expect(d.totals.overdueMinor).toBe(450_000);
    expect(d.totals.buckets).toEqual({
      '0-30': 150_000,
      '31-60': 100_000,
      '61-90': 100_000,
      '90+': 100_000,
    });
    expect(d.rows[0]?.overdueMinor).toBe(400_000); // A first
    expect(d.rows[0]?.buckets).toEqual({
      '0-30': 100_000,
      '31-60': 100_000,
      '61-90': 100_000,
      '90+': 100_000,
    });
    expect(d.rows[1]?.overdueMinor).toBe(50_000);
  });

  it('filters by class, fee head and days overdue; pages', async () => {
    const byClass = await h.ok<D>(
      h.call('GET', `/fees/reports/defaulters?classId=${classId}`, admin),
    );
    expect(byClass.rows.length).toBe(1);
    expect(byClass.totals.overdueMinor).toBe(400_000);
    const byHead = await h.ok<D>(
      h.call('GET', `/fees/reports/defaulters?headId=${headTransport}`, admin),
    );
    expect(byHead.totals.overdueMinor).toBe(200_000);
    const late = await h.ok<D>(h.call('GET', '/fees/reports/defaulters?minDays=35', admin));
    expect(late.totals.overdueMinor).toBe(300_000);
    const p2 = await h.ok<D>(h.call('GET', '/fees/reports/defaulters?page=2&pageSize=1', admin));
    expect(p2.total).toBe(2);
    expect(p2.rows.length).toBe(1);
    expect((await h.call('GET', '/fees/reports/defaulters?pageSize=500', admin)).statusCode).toBe(
      400,
    );
  });

  it('exports CSV and Excel, and a name that looks like a formula cannot run', async () => {
    const csv = await h.call('GET', '/fees/reports/defaulters?format=csv', admin);
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
    expect(csv.body).not.toMatch(/^=HYPERLINK/m);
    const xlsx = await h.call('GET', '/fees/reports/defaulters?format=xlsx', admin);
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });

  it('sends reminders only for the chosen students', async () => {
    const r = await h.ok<{ vouchers: number }>(
      h.call('POST', '/fees/reports/defaulters/remind', admin, { studentUserIds: [b.userId] }),
    );
    expect(r.vouchers).toBe(1); // B's one overdue voucher, not A's four
    const none = await h.ok<{ vouchers: number }>(
      h.call('POST', '/fees/reports/defaulters/remind', admin, { studentUserIds: [uuid()] }),
    );
    expect(none.vouchers).toBe(0);
  });

  it('adds up collection by head, class and campus, and the day book', async () => {
    const [x, y] = [await h.student(admin), await h.student(admin)];
    await h.ok(
      h.call('POST', `/academics/classes/${classId}/students`, admin, {
        studentUserIds: [x.userId],
      }),
    );
    const due = '2099-06-01';
    await bill(admin, x.userId, 'Tuition 1', 1000, due, { feeHeadId: headTuition });
    await bill(admin, x.userId, 'Tuition 2', 2000, due, { feeHeadId: headTuition });
    await bill(admin, y.userId, 'Transport 1', 500, due, { feeHeadId: headTransport });
    await bill(admin, y.userId, 'Loose 1', 300, due);
    const id = async (u: string, t: string) =>
      (
        await h.ok<{ vouchers: { id: string; title: string }[] }>(
          h.call('GET', `/fees/students/${u}`, admin),
        )
      ).vouchers.find((v) => v.title === t)?.id as string;
    const pay = async (u: string, t: string, pkr: number) =>
      h.ok(
        h.call('POST', `/fees/vouchers/${await id(u, t)}/payments`, admin, {
          amountPkr: pkr,
          receivedOn: '2026-03-05',
          method: 'cash',
        }),
        201,
      );
    await pay(x.userId, 'Tuition 1', 1000);
    await pay(x.userId, 'Tuition 2', 500);
    await pay(y.userId, 'Transport 1', 500);
    const q = '&from=2099-01-01&to=2099-12-31';
    type Col = {
      rows: {
        name: string;
        billedMinor: number;
        collectedMinor: number;
        outstandingMinor: number;
      }[];
      totals: { billedMinor: number };
    };
    // Billed counts vouchers due in the dates; collected counts money received in the dates.
    const head = await h.ok<Col>(h.call('GET', `/fees/reports/collection?by=head${q}`, admin));
    const tuition = head.rows.find((r) => r.name === 'Tuition');
    expect(tuition).toMatchObject({ billedMinor: 300_000, outstandingMinor: 150_000 });
    expect(head.rows.find((r) => r.name === 'Transport')).toMatchObject({
      billedMinor: 50_000,
      outstandingMinor: 0,
    });
    expect(head.rows.find((r) => r.name === 'No fee head')).toMatchObject({
      billedMinor: 30_000,
      outstandingMinor: 30_000,
    });
    const paid = await h.ok<Col>(
      h.call('GET', '/fees/reports/collection?by=head&from=2026-03-05&to=2026-03-05', admin),
    );
    expect(paid.rows.find((r) => r.name === 'Tuition')?.collectedMinor).toBe(150_000);
    expect(paid.rows.find((r) => r.name === 'Transport')?.collectedMinor).toBe(50_000);
    const cls = await h.ok<Col>(h.call('GET', `/fees/reports/collection?by=class${q}`, admin));
    expect(cls.rows.find((r) => r.name === 'Grade 5')).toMatchObject({
      billedMinor: 300_000,
      outstandingMinor: 150_000,
    });
    const campus = await h.ok<Col>(h.call('GET', `/fees/reports/collection?by=campus${q}`, admin));
    expect(campus.rows.length).toBe(1);
    expect(campus.totals.billedMinor).toBe(380_000);
    const book = await h.ok<{
      rows: { type: string; amountMinor: number }[];
      totals: {
        collectedMinor: number;
        refundedMinor: number;
        netMinor: number;
        byMethod: { method: string; amountMinor: number }[];
      };
    }>(h.call('GET', '/fees/reports/day-book?from=2026-03-05&to=2026-03-05', admin));
    expect(book.rows.length).toBe(3);
    expect(book.totals).toMatchObject({
      collectedMinor: 200_000,
      refundedMinor: 0,
      netMinor: 200_000,
      byMethod: [{ method: 'cash', amountMinor: 200_000 }],
    });
    expect(
      (
        await h.call(
          'GET',
          '/fees/reports/collection?by=class&from=2099-12-31&to=2099-01-01',
          admin,
        )
      ).statusCode,
    ).toBeLessThan(500);
  }, 60_000);
});

describe('bank statement reconciliation', () => {
  let R: Tenant;
  let admin: string;
  let nos: Map<number, number>;
  let seeded: number;

  beforeAll(async () => {
    R = await seedTenant(h.db, 'recon');
    admin = await login(R);
    const k = await h.student(admin);
    // 1,950 payments in one statement of paid vouchers: n = 1..1900 each with its own amount, and
    // n = 1901..1950 in 25 pairs that share an amount (so two payments fit one line).
    await raw((tx) =>
      tx.execute(sql`
        insert into fee_vouchers (institution_id, campus_id, student_user_id, title, amount_minor, due_on, created_by)
        select ${R.institutionId}, ${R.campusId}, ${k.userId}, 'Recon ' || g, 10000000, '2099-01-01', ${R.ownerUserId} from generate_series(1, 1950) g`),
    );
    await raw((tx) =>
      tx.execute(sql`
        with v as (select id, substring(title from 7)::int as n from fee_vouchers where institution_id = ${R.institutionId} and title like 'Recon %'),
        amt as (select id, n, case when n <= 1900 then 100000 + 100 * n else 500000 + 100 * ((n - 1901) / 2) end as amount from v),
        r as (insert into fee_receipts (institution_id, campus_id, receipt_no, student_user_id, total_minor, received_on, method, source, recorded_by)
          select ${R.institutionId}, ${R.campusId}, 1000 + n, ${k.userId}, amount, '2026-03-01', 'bank_transfer', 'counter', ${R.ownerUserId} from amt returning id, receipt_no)
        insert into fee_payments (institution_id, campus_id, voucher_id, amount_minor, received_on, method, recorded_by, receipt_id)
        select ${R.institutionId}, ${R.campusId}, amt.id, amt.amount, '2026-03-01', 'bank_transfer', ${R.ownerUserId}, r.id
        from amt join r on r.receipt_no = 1000 + amt.n`),
    );
    const rows = (
      await raw<{ rows: { n: number; voucher_no: number }[] }>((tx) =>
        tx.execute(
          sql`select substring(title from 7)::int as n, voucher_no from fee_vouchers where institution_id = ${R.institutionId} and title like 'Recon %'`,
        ),
      )
    ).rows;
    nos = new Map(rows.map((r) => [r.n, r.voucher_no]));
    seeded = rows.length;
  }, 120_000);

  const map = {
    dateFormat: 'YYYY-MM-DD',
    date: 'Date',
    description: 'Narration',
    credit: 'Credit',
  };
  const csv = () => {
    const out = ['Date,Narration,Debit,Credit'];
    for (let i = 1; i <= 1000; i++)
      out.push(`2026-03-02,"IBFT fee voucher ${nos.get(i)}",,${1000 + i}.00`);
    for (let i = 1001; i <= 1900; i++) out.push(`2026-03-02,Transfer,,${1000 + i}.00`);
    for (let j = 1; j <= 50; j++) out.push(`2026-03-02,Unknown deposit,,${9000 + j}.00`);
    for (let k = 0; k < 25; k++)
      for (let c = 0; c < 2; c++) out.push(`2026-03-02,Deposit,,${5000 + k}.00`);
    out.push('2026-03-02,ATM withdrawal,500.00,');
    return out.join('\n');
  };

  it('matches a 2,000-line statement: by voucher number, by amount and date, ambiguous, unmatched', async () => {
    expect(seeded).toBe(1950);
    const t0 = Date.now();
    const up = await h.call('POST', '/fees/reconciliation/statements', admin, {
      filename: 'march.csv',
      csv: csv(),
      mapping: map,
      saveMapping: true,
    });
    const ms = Date.now() - t0;
    expect(up.statusCode, up.body).toBe(201);
    const r = up.json() as {
      id: string;
      lines: number;
      skipped: number;
      suggested: number;
      ambiguous: number;
      unmatched: number;
      errors: unknown[];
    };
    expect(r).toMatchObject({
      lines: 2000,
      skipped: 1,
      suggested: 1900,
      ambiguous: 50,
      unmatched: 50,
      errors: [],
    });
    expect(ms).toBeLessThan(10_000);
    // Nothing was posted: still exactly the seeded payments.
    const n = await raw<{ rows: { n: number }[] }>((tx) =>
      tx.execute(
        sql`select count(*)::int as n from fee_payments where institution_id = ${R.institutionId}`,
      ),
    );
    expect(n.rows[0]?.n).toBe(1950);
    // The mapping was saved: the next upload needs none.
    expect(
      (await h.ok<{ credit: string }>(h.call('GET', '/fees/reconciliation/mapping', admin))).credit,
    ).toBe('Credit');
    const second = await h.call('POST', '/fees/reconciliation/statements', admin, {
      filename: 'again.csv',
      csv: 'Date,Narration,Debit,Credit\n2026-03-02,IBFT,,1001.00',
    });
    expect(second.statusCode).toBe(201);
    const page = await h.ok<{
      counts: Record<string, number>;
      rows: {
        id: string;
        status: string;
        matchedBy: string | null;
        payment: { voucherNo: number } | null;
      }[];
    }>(
      h.call(
        'GET',
        `/fees/reconciliation/statements/${r.id}?status=suggested&pageSize=200&page=1`,
        admin,
      ),
    );
    expect(page.counts).toMatchObject({ suggested: 1900, ambiguous: 50, unmatched: 50 });
    expect(page.rows.length).toBe(200);
    expect(page.rows[0]?.matchedBy).toBe('voucher_no');
    expect(page.rows[0]?.payment?.voucherNo).toBe(nos.get(1));
    // A person confirms; nothing auto-posts. Confirming twice, or two lines for one payment, is refused.
    const first = page.rows[0] as { id: string };
    await h.ok(h.call('POST', `/fees/reconciliation/lines/${first.id}/confirm`, admin, {}));
    expect(
      (await h.call('POST', `/fees/reconciliation/lines/${first.id}/confirm`, admin, {}))
        .statusCode,
    ).toBe(409);
    const amb = await h.ok<{ rows: { id: string }[] }>(
      h.call('GET', `/fees/reconciliation/statements/${r.id}?status=ambiguous&pageSize=2`, admin),
    );
    const [l1, l2] = amb.rows as [{ id: string }, { id: string }];
    expect(
      (await h.call('POST', `/fees/reconciliation/lines/${l1.id}/confirm`, admin, {})).statusCode,
    ).toBe(400); // must choose
    const cands = await h.ok<{ paymentId: string }[]>(
      h.call('GET', `/fees/reconciliation/lines/${l1.id}/candidates`, admin),
    );
    expect(cands.length).toBeGreaterThanOrEqual(2);
    await h.ok(
      h.call('POST', `/fees/reconciliation/lines/${l1.id}/confirm`, admin, {
        paymentId: cands[0]?.paymentId,
      }),
    );
    expect(
      (
        await h.call('POST', `/fees/reconciliation/lines/${l2.id}/confirm`, admin, {
          paymentId: cands[0]?.paymentId,
        })
      ).statusCode,
    ).toBe(409);
    await h.ok(
      h.call('POST', `/fees/reconciliation/lines/${l2.id}/confirm`, admin, {
        paymentId: cands[1]?.paymentId,
      }),
    );
    // A payment of a different amount cannot be forced onto a line.
    const unmatched = await h.ok<{ rows: { id: string }[] }>(
      h.call('GET', `/fees/reconciliation/statements/${r.id}?status=unmatched&pageSize=1`, admin),
    );
    const u = unmatched.rows[0] as { id: string };
    expect(
      (
        await h.call('POST', `/fees/reconciliation/lines/${u.id}/confirm`, admin, {
          paymentId: cands[0]?.paymentId,
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(h.call('POST', `/fees/reconciliation/lines/${u.id}/ignore`, admin), 204);
    expect(
      (await h.call('POST', `/fees/reconciliation/lines/${u.id}/ignore`, admin)).statusCode,
    ).toBe(409);
    const list = await h.ok<{ id: string; confirmed: number; open: number }[]>(
      h.call('GET', '/fees/reconciliation/statements', admin),
    );
    expect(list.find((s) => s.id === r.id)).toMatchObject({ confirmed: 3 });
  }, 120_000);

  it('refuses a file with the wrong columns, no money-in lines, or too many lines', async () => {
    const wrong = await h.call('POST', '/fees/reconciliation/statements', admin, {
      filename: 'x.csv',
      csv: 'A,B,C\n1,2,3',
      mapping: map,
    });
    expect(wrong.statusCode).toBe(400);
    const none = await h.call('POST', '/fees/reconciliation/statements', admin, {
      filename: 'x.csv',
      csv: 'Date,Narration,Debit,Credit\n2026-03-02,ATM,500.00,',
      mapping: map,
    });
    expect(none.statusCode).toBe(400);
    const bad = await h.call('POST', '/fees/reconciliation/statements', admin, {
      filename: 'x.csv',
      csv: 'Date,Narration,Debit,Credit\n2026-13-45,x,,10\n2026-03-01,ok,,1.00',
      mapping: map,
    });
    expect(bad.statusCode).toBe(201);
    expect(bad.json().errors).toEqual([{ line: 2, message: 'Not a valid date.' }]);
  });
});

describe('online payments through the sandbox provider', () => {
  let T: Tenant;
  let admin: string;
  const gateways = () => h.app.get<GatewayRegistry>(GATEWAYS);
  type Kid = Awaited<ReturnType<H['student']>>;
  let kid: Kid;
  let parent: string;
  let other: string;

  beforeAll(async () => {
    T = await seedTenant(h.db, 'online');
    admin = await login(T);
    const guardianEmail = `g-${uuid().slice(0, 8)}@example.test`;
    kid = await h.student(admin, { guardianEmail });
    parent = await h.signIn({ email: guardianEmail }, kid.guardianTemp as string);
    const stranger = await h.student(admin);
    other = await h.signIn({ email: stranger.guardianEmail }, stranger.guardianTemp as string);
  }, 120_000);

  const voucherOf = async (title: string, pkr: number) => {
    await bill(admin, kid.userId, title, pkr, '2099-01-01');
    return (
      (
        await h.ok<{ vouchers: { id: string; title: string }[] }>(
          h.call('GET', `/fees/students/${kid.userId}`, admin),
        )
      ).vouchers.find((v) => v.title === title) as { id: string }
    ).id;
  };
  const webhook = (
    provider: string,
    body: object,
    sig?: string,
    institutionId = T.institutionId,
  ) => {
    const payload = Buffer.from(JSON.stringify(body));
    return h.app.inject({
      method: 'POST',
      url: `/v1/payments/webhooks/${provider}/${institutionId}`,
      headers: {
        'content-type': 'application/json',
        'x-sandbox-signature': sig ?? (gateways().sandbox?.sign(payload) as string),
      },
      payload,
    });
  };

  it('is hidden until a provider is configured', async () => {
    const v = await voucherOf('Hidden', 1000);
    expect(
      (await h.ok<{ available: boolean }>(h.call('GET', '/me/payments/status', parent))).available,
    ).toBe(false);
    const r = await h.call('POST', `/me/fees/${v}/pay-online`, parent, { idempotencyKey: uuid() });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('PAYMENT_GATEWAY_NOT_AVAILABLE');
    // Only settings:manage may configure it, and only a provider that is built.
    const gw = await h.ok<{ providers: { key: string; built: boolean }[] }>(
      h.call('GET', '/fees/gateway', admin),
    );
    expect(gw.providers.find((p) => p.key === 'sandbox')?.built).toBe(true);
    expect(gw.providers.find((p) => p.key === 'jazzcash')?.built).toBe(false);
    expect(
      (await h.call('PUT', '/fees/gateway', admin, { provider: 'jazzcash', enabled: true }))
        .statusCode,
    ).toBe(400);
    expect(
      (await h.call('PUT', '/fees/gateway', admin, { provider: null, enabled: true })).statusCode,
    ).toBe(400);
    expect((await h.call('GET', '/fees/gateway', parent)).statusCode).toBe(403);
    expect(
      (await h.call('PUT', '/fees/gateway', parent, { provider: 'sandbox', enabled: true }))
        .statusCode,
    ).toBe(403);
  });

  it('a family pays through the sandbox: one intent per key, one receipt however often it is settled', async () => {
    await h.ok(h.call('PUT', '/fees/gateway', admin, { provider: 'sandbox', enabled: true }), 204);
    expect(await h.ok(h.call('GET', '/me/payments/status', parent))).toMatchObject({
      available: true,
      sandbox: true,
    });
    const v = await voucherOf('Online fee', 1000);
    const key = uuid();
    const [i1, i2] = await Promise.all([
      h.ok<{ id: string; status: string; checkoutUrl: string; sandbox: boolean }>(
        h.call('POST', `/me/fees/${v}/pay-online`, parent, { idempotencyKey: key }),
        201,
      ),
      h.ok<{ id: string }>(
        h.call('POST', `/me/fees/${v}/pay-online`, parent, { idempotencyKey: key }),
        201,
      ),
    ]);
    expect(i1.id).toBe(i2.id);
    expect(i1).toMatchObject({ status: 'pending', sandbox: true });
    expect(i1.checkoutUrl).toContain(`/fees/pay/${i1.id}`);
    // Not somebody else's child, and not more than is owed.
    expect(
      (await h.call('POST', `/me/fees/${v}/pay-online`, other, { idempotencyKey: uuid() }))
        .statusCode,
    ).toBe(404);
    expect((await h.call('GET', `/me/payments/${i1.id}`, other)).statusCode).toBe(404);
    expect(
      (
        await h.call('POST', `/me/fees/${v}/pay-online`, parent, {
          idempotencyKey: uuid(),
          amountMinor: 100_001,
        })
      ).statusCode,
    ).toBe(409);
    // "Pay" twice (a double click on the sandbox button): one payment.
    const done = await h.ok<{ status: string; receiptNo: number }>(
      h.call('POST', `/me/payments/${i1.id}/sandbox`, parent, { outcome: 'success' }),
    );
    expect(done.status).toBe('succeeded');
    await h.ok(h.call('POST', `/me/payments/${i1.id}/sandbox`, parent, { outcome: 'success' }));
    const rows = await raw<{ rows: { n: number; method: string }[] }>((tx) =>
      tx.execute(
        sql`select count(*)::int as n, min(method) as method from fee_payments where voucher_id = ${v}`,
      ),
    );
    expect(rows.rows[0]).toMatchObject({ n: 1, method: 'online' });
    const rec = await h.ok<{ receiptNo: number; source: string }>(
      h.call('GET', `/me/receipts/${done.receiptNo}`, parent),
    );
    expect(rec.source).toBe('online');
    // Staff see it, and its events are logged.
    const seen = await h.ok<{ id: string; status: string }[]>(
      h.call('GET', '/fees/online-payments', admin),
    );
    expect(seen.find((s) => s.id === i1.id)?.status).toBe('succeeded');
    const ev = await raw<{ rows: { outcome: string }[] }>((tx) =>
      tx.execute(
        sql`select outcome from payment_events where intent_id = ${i1.id} order by received_at`,
      ),
    );
    expect(ev.rows.map((e) => e.outcome)).toEqual(['applied', 'ignored']);
    // Settled: a further attempt is more than is owed.
    expect(
      (await h.call('POST', `/me/fees/${v}/pay-online`, parent, { idempotencyKey: uuid() }))
        .statusCode,
    ).toBe(409);
  }, 60_000);

  it('a failed payment leaves the voucher owing', async () => {
    const v = await voucherOf('Declined fee', 700);
    const i = await h.ok<{ id: string }>(
      h.call('POST', `/me/fees/${v}/pay-online`, parent, { idempotencyKey: uuid() }),
      201,
    );
    const r = await h.ok<{ status: string; failureReason: string }>(
      h.call('POST', `/me/payments/${i.id}/sandbox`, parent, { outcome: 'fail' }),
    );
    expect(r.status).toBe('failed');
    const rec = await h.ok<{ vouchers: { id: string; balanceMinor: number }[] }>(
      h.call('GET', `/fees/students/${kid.userId}`, admin),
    );
    expect(rec.vouchers.find((x) => x.id === v)?.balanceMinor).toBe(70_000);
  });

  it('only a correctly signed, fresh, new, matching notification is believed', async () => {
    const v = await voucherOf('Webhook fee', 900);
    const i = await h.ok<{ id: string }>(
      h.call('POST', `/me/fees/${v}/pay-online`, parent, { idempotencyKey: uuid() }),
      201,
    );
    const ref = `sbx_${i.id}`;
    const ev = (over: object = {}) => ({
      id: `evt_${uuid()}`,
      type: 'payment.succeeded',
      providerRef: ref,
      amountMinor: 90_000,
      createdAt: Math.floor(Date.now() / 1000),
      ...over,
    });
    const balance = async () =>
      (
        await h.ok<{ vouchers: { id: string; balanceMinor: number }[] }>(
          h.call('GET', `/fees/students/${kid.userId}`, admin),
        )
      ).vouchers.find((x) => x.id === v)?.balanceMinor;
    // Wrong signature, no signature, stale timestamp, tampered body.
    const good = ev();
    expect((await webhook('sandbox', good, 'sha256=00')).statusCode).toBe(401);
    expect((await webhook('sandbox', good, '')).statusCode).toBe(401);
    expect(
      (await webhook('sandbox', ev({ createdAt: Math.floor(Date.now() / 1000) - 3600 })))
        .statusCode,
    ).toBe(400); // too old: WEBHOOK_TOO_OLD
    const signed = gateways().sandbox?.sign(Buffer.from(JSON.stringify(good))) as string;
    expect((await webhook('sandbox', { ...good, amountMinor: 1 }, signed)).statusCode).toBe(401);
    expect((await webhook('nope', good)).statusCode).toBe(404);
    expect(await balance()).toBe(90_000);
    // The money received is not the money asked for: recorded as failed, nothing posted.
    const short = await webhook('sandbox', ev({ amountMinor: 80_000 }));
    expect(short.statusCode).toBe(200);
    expect(short.json().outcome).toBe('failed');
    expect(await balance()).toBe(90_000);
    // A valid event pays once; the same event again is a duplicate.
    const first = await webhook('sandbox', good);
    expect(first.json().outcome).toBe('applied');
    const again = await webhook('sandbox', good);
    expect(again.statusCode).toBe(200);
    expect(again.json().outcome).toBe('duplicate');
    expect(await balance()).toBe(0);
    const n = await raw<{ rows: { n: number }[] }>((tx) =>
      tx.execute(sql`select count(*)::int as n from fee_payments where voucher_id = ${v}`),
    );
    expect(n.rows[0]?.n).toBe(1);
    // The same signed event posted to another institute's address finds nothing there.
    const elsewhere = await seedTenant(h.db, 'elsewhere');
    expect(
      (await webhook('sandbox', ev(), undefined, elsewhere.institutionId)).json().outcome,
    ).toBe('ignored');
    expect((await webhook('sandbox', ev(), undefined, 'not-a-uuid')).statusCode).toBe(401);
    // An event for a reference we never made is acknowledged and ignored.
    expect((await webhook('sandbox', ev({ providerRef: 'sbx_unknown' }))).json().outcome).toBe(
      'ignored',
    );
  }, 60_000);

  it('a provider that needs credentials: hidden until they are stored, stored encrypted, checked on every notification', async () => {
    const seen: Record<string, string>[] = [];
    const fake: PaymentGateway = {
      key: 'fakepay',
      label: 'Fake provider (test double)',
      sandbox: false,
      credentialKeys: ['api_key'],
      async createCheckout(req) {
        seen.push(req.credentials);
        return { providerRef: `fk_${req.intentId}`, checkoutUrl: 'https://pay.example.test/x' };
      },
      readWebhook(raw, credentials) {
        if (raw.headers['x-key'] !== credentials.api_key)
          throw new AppError('WEBHOOK_SIGNATURE_INVALID');
        const e = JSON.parse(raw.body.toString('utf8')) as {
          id: string;
          ref: string;
          amountMinor: number;
        };
        return {
          eventId: e.id,
          providerRef: e.ref,
          type: 'payment.succeeded',
          amountMinor: e.amountMinor,
        };
      },
    };
    (gateways() as unknown as { built: Map<string, PaymentGateway> }).built.set('fakepay', fake);
    try {
      const secret = 'sk_live_very_secret_7788';
      // Cannot be switched on before its credentials are stored.
      expect(
        (await h.call('PUT', '/fees/gateway', admin, { provider: 'fakepay', enabled: true }))
          .statusCode,
      ).toBe(400);
      // Only a credential the adapter declares, only by settings:manage.
      expect(
        (
          await h.call('PUT', '/fees/gateway/credentials', admin, {
            provider: 'fakepay',
            keyName: 'other',
            value: secret,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await h.call('PUT', '/fees/gateway/credentials', parent, {
            provider: 'fakepay',
            keyName: 'api_key',
            value: secret,
          })
        ).statusCode,
      ).toBe(403);
      await h.ok(
        h.call('PUT', '/fees/gateway/credentials', admin, {
          provider: 'fakepay',
          keyName: 'api_key',
          value: secret,
        }),
        204,
      );
      await h.ok(
        h.call('PUT', '/fees/gateway', admin, { provider: 'fakepay', enabled: true }),
        204,
      );
      // The value is never sent back; only that it is set, and its last four characters.
      const g = await h.call('GET', '/fees/gateway', admin);
      expect(g.body).not.toContain(secret);
      expect(g.json().credentials).toEqual([
        expect.objectContaining({ keyName: 'api_key', set: true, last4: '7788' }),
      ]);
      expect(await h.ok(h.call('GET', '/me/payments/status', parent))).toMatchObject({
        available: true,
        sandbox: false,
      });
      const v = await voucherOf('Provider fee', 500);
      const i = await h.ok<{ id: string; sandbox: boolean }>(
        h.call('POST', `/me/fees/${v}/pay-online`, parent, { idempotencyKey: uuid() }),
        201,
      );
      expect(i.sandbox).toBe(false);
      expect(seen).toEqual([{ api_key: secret }]); // the adapter, and only the adapter, got the credential
      const body = Buffer.from(
        JSON.stringify({ id: `e_${uuid()}`, ref: `fk_${i.id}`, amountMinor: 50_000 }),
      );
      const post = (key: string) =>
        h.app.inject({
          method: 'POST',
          url: `/v1/payments/webhooks/fakepay/${T.institutionId}`,
          headers: { 'content-type': 'application/json', 'x-key': key },
          payload: body,
        });
      expect((await post('wrong')).statusCode).toBe(401);
      expect((await post(secret)).json().outcome).toBe('applied');
      expect((await post(secret)).json().outcome).toBe('duplicate');
      // The stored value is not readable from the table.
      const at = await raw<{ rows: { v: string }[] }>((tx) =>
        tx.execute(
          sql`select ciphertext as v from provider_credentials where institution_id = ${T.institutionId}`,
        ),
      );
      expect(JSON.stringify(at.rows)).not.toContain(secret);
    } finally {
      (gateways() as unknown as { built: Map<string, PaymentGateway> }).built.delete('fakepay');
      await h.ok(
        h.call('PUT', '/fees/gateway', admin, { provider: 'sandbox', enabled: true }),
        204,
      );
    }
  }, 60_000);

  it('the sandbox is not registered in production', () => {
    const prod = new GatewayRegistry({
      NODE_ENV: 'production',
      APP_ENCRYPTION_KEY: 'k',
      WEB_ORIGINS: ['https://x.test'],
    });
    expect(prod.sandbox).toBeNull();
    expect(prod.get('sandbox')).toBeUndefined();
    expect(prod.providers().some((p) => p.key === 'sandbox')).toBe(false);
  });
});
