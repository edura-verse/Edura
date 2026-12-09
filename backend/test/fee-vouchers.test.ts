import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rupeesInWords } from '../src/modules/fees/application/voucher-pdf.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;

type V = { id: string; voucherNo: number; studentUserId: string };
async function voucherFor(userId: string, title = 'Tuition fee') {
  await h.ok(
    h.call('POST', '/fees/vouchers', h.adminA, {
      title,
      amountPkr: 3199,
      dueOn: '2099-12-14',
      studentUserIds: [userId],
      charges: [{ label: 'Air conditioning', amountPkr: 500 }],
      lateFee: { mode: 'day', amountPkr: 20 },
    }),
    201,
  );
  const list = await h.ok<V[]>(h.call('GET', '/fees/vouchers', h.adminA));
  return list.find((v) => v.studentUserId === userId) as V;
}

describe('amounts in words', () => {
  it('uses lakh and crore, and adds paisa', () => {
    expect(rupeesInWords(319_900)).toBe('Rupees three thousand one hundred ninety-nine only');
    expect(rupeesInWords(10_000_000)).toBe('Rupees one lakh only');
    expect(rupeesInWords(2_147_483_647)).toBe(
      'Rupees two crore fourteen lakh seventy-four thousand eight hundred thirty-six and forty-seven paisa only',
    );
    expect(rupeesInWords(0)).toBe('Rupees zero only');
  });
});

describe('fee vouchers: numbers, lookup, record, PDF, notifications', () => {
  it('numbers every voucher uniquely and finds it by number, only in its own school', async () => {
    const [k1, k2] = [await h.student(h.adminA), await h.student(h.adminA)];
    const [v1, v2] = [await voucherFor(k1.userId), await voucherFor(k2.userId)];
    expect(v1.voucherNo).toBeGreaterThanOrEqual(100_001);
    expect(v2.voucherNo).not.toBe(v1.voucherNo);
    const found = await h.ok<{ id: string; student: { name: string } }>(
      h.call('GET', `/fees/vouchers/by-number/${v1.voucherNo}`, h.adminA),
    );
    expect(found.id).toBe(v1.id);
    expect(found.student.name).toContain('Kid');
    expect(
      (await h.call('GET', `/fees/vouchers/by-number/${v1.voucherNo}`, h.adminB)).statusCode,
    ).toBe(404);
    expect((await h.call('GET', '/fees/vouchers/by-number/abc', h.adminA)).statusCode).toBe(400);
  }, 60_000);

  it('tells the student and the guardian that a voucher was issued', async () => {
    const k = await h.student(h.adminA);
    await voucherFor(k.userId, 'Notice fee');
    const rows = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute<{ n: number }>(sql`
        select count(*)::int as n from notifications n
        where n.kind = 'fee_voucher' and n.body like 'Notice fee:%'
          and (n.recipient_user_id = ${k.userId}
            or n.recipient_user_id in (select guardian_user_id from guardian_links where student_user_id = ${k.userId}))`),
    );
    expect(rows.rows[0]?.n).toBe(2);
  }, 60_000);

  it('lists every student sharing a roll number and shows their whole record', async () => {
    const [k1, k2] = [await h.student(h.adminA), await h.student(h.adminA)];
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(
        sql`update students set placement_roll_no = 'R-77' where user_id in (${k1.userId}, ${k2.userId})`,
      ),
    );
    const hits = await h.ok<{ userId: string; rollNo: string }[]>(
      h.call('GET', '/fees/students?q=r-77', h.adminA),
    );
    expect(hits.map((x) => x.userId).sort()).toEqual([k1.userId, k2.userId].sort());
    expect((await h.call('GET', '/fees/students?q=r-77', h.adminB)).json()).toEqual([]);

    const v = await voucherFor(k1.userId);
    await h.ok(
      h.call('POST', `/fees/vouchers/${v.id}/payments`, h.adminA, {
        amountPkr: 1000,
        receivedOn: '2026-01-05',
        method: 'cash',
      }),
      201,
    );
    const rec = await h.ok<{
      student: { rollNo: string };
      totals: { billedMinor: number; paidMinor: number; dueMinor: number };
      vouchers: { voucherNo: number }[];
      payments: { voucherNo: number; amountMinor: number }[];
    }>(h.call('GET', `/fees/students/${k1.userId}`, h.adminA));
    expect(rec.student.rollNo).toBe('R-77');
    expect(rec.totals).toMatchObject({
      billedMinor: 369_900,
      paidMinor: 100_000,
      dueMinor: 269_900,
    });
    expect(rec.payments).toEqual([
      expect.objectContaining({ voucherNo: v.voucherNo, amountMinor: 100_000 }),
    ]);
    expect((await h.call('GET', `/fees/students/${k1.userId}`, h.adminB)).statusCode).toBe(404);
  }, 60_000);

  it('prints three copies a page, with the logo, and only the family own vouchers', async () => {
    const up = await h.app.inject({
      method: 'PUT',
      url: '/v1/settings/logo',
      headers: {
        cookie: h.adminA,
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
      },
      payload: PNG,
    });
    expect(up.statusCode).toBe(204);
    const bad = await h.app.inject({
      method: 'PUT',
      url: '/v1/settings/logo',
      headers: {
        cookie: h.adminA,
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
      },
      payload: Buffer.from('GIF89a not a png'),
    });
    expect(bad.statusCode).toBe(415);
    // Bank details are the Super Admin's now (Admin -> Organization, see payment-details.test.ts).
    await h.ok(
      h.call('POST', '/org/payment-details', h.adminA, {
        kind: 'bank',
        label: 'Meezan',
        bankName: 'Meezan Bank',
        accountTitle: 'Alpha School',
        accountNo: '0101-0123456789',
        iban: 'pk36 scbl 0000 0011 2345 6702',
      }),
      201,
    );
    expect(
      (await h.ok<{ hasPaymentDetails: boolean }>(h.call('GET', '/settings', h.adminA)))
        .hasPaymentDetails,
    ).toBe(true);

    const [mine, other] = [await h.student(h.adminA), await h.student(h.adminA)];
    const [v1, v2] = [await voucherFor(mine.userId), await voucherFor(other.userId)];
    const one = await h.call('GET', `/fees/vouchers/${v1.id}/pdf`, h.adminA);
    expect(one.statusCode).toBe(200);
    expect(one.headers['content-type']).toBe('application/pdf');
    expect(one.headers['content-disposition']).toContain(`voucher-${v1.voucherNo}.pdf`);
    expect(one.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(one.rawPayload)).toBe(1);
    expect(one.rawPayload.toString('latin1')).toContain('/Subtype /Image');

    const many = await h.call('POST', '/fees/vouchers/pdf', h.adminA, { ids: [v1.id, v2.id] });
    expect(many.statusCode).toBe(200);
    expect(pages(many.rawPayload)).toBe(2);
    expect((await h.call('GET', `/fees/vouchers/${v1.id}/pdf`, h.adminB)).statusCode).toBe(404);

    const parent = await h.signIn({ email: mine.guardianEmail }, mine.guardianTemp as string);
    expect((await h.call('GET', `/me/fees/${v1.id}/pdf`, parent)).statusCode).toBe(200);
    expect((await h.call('GET', `/me/fees/${v2.id}/pdf`, parent)).statusCode).toBe(404);
    const kid = await h.signIn({ school: h.A.slug, username: mine.username }, mine.tempPassword);
    expect((await h.call('GET', `/me/fees/${v1.id}/pdf`, kid)).statusCode).toBe(200);
    expect((await h.call('GET', `/fees/vouchers/${v1.id}/pdf`, kid)).statusCode).toBe(403);
  }, 90_000);
});
