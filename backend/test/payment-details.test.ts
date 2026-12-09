import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openPdf, pageText } from '../src/platform/pdf/open.js';
import { harness } from './harness.js';

// Where families pay (owner request 2026-12-09): the Super Admin keeps bank accounts and notes for
// the organization, one default, and points institutes or campuses at others. Each voucher prints
// the entry for its campus: campus -> institute -> organization default.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const BANK = {
  kind: 'bank',
  label: 'HBL Main',
  bankName: 'Habib Bank Limited',
  branchName: 'Gulberg',
  branchCode: '0123',
  accountTitle: 'Alpha School',
  accountNo: '0101-0123456789',
  iban: 'pk36 scbl 0000 0011 2345 6702',
};
const NOTE = {
  kind: 'note',
  label: 'Cash at office',
  note: 'Pay in cash at the school office, Monday to Saturday 8 am to 1 pm.',
};

/** All the text of a PDF, pieces joined with spaces. */
async function text(pdf: Buffer) {
  const doc = await openPdf(new Uint8Array(pdf));
  const read = { items: 0 };
  let out = '';
  for (let p = 1; p <= doc.numPages; p++)
    for (const it of await pageText(await doc.getPage(p), read))
      if ('str' in it) out += `${it.str} `;
  await doc.loadingTask.destroy();
  return out.replace(/\s+/g, ' ');
}

let voucherId: string;
let campusId: string;
let student: Awaited<ReturnType<H['student']>>;
const pdf = async () => {
  const r = await h.call('GET', `/fees/vouchers/${voucherId}/pdf`, h.adminA);
  expect(r.statusCode, r.body).toBe(200);
  return text(r.rawPayload);
};
const add = async (body: object) =>
  (await h.ok<{ id: string }>(h.call('POST', '/org/payment-details', h.adminA, body), 201)).id;
const assign = (body: object, cookie = h.adminA, inst = h.A.institutionId) =>
  h.call('PUT', `/org/institutes/${inst}/payment-detail`, cookie, body);

describe('payment details', () => {
  it('a voucher with nothing set prints no bank and says pay at the office', async () => {
    student = await h.student(h.adminA);
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        title: 'Tuition fee',
        amountPkr: 2500,
        dueOn: '2099-12-14',
        studentUserIds: [student.userId],
      }),
      201,
    );
    const list = await h.ok<{ id: string; studentUserId: string }[]>(
      h.call('GET', '/fees/vouchers', h.adminA),
    );
    voucherId = list.find((v) => v.studentUserId === student.userId)?.id as string;
    campusId = (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ c: string }>(
          sql`select campus_id as c from fee_vouchers where id = ${voucherId}`,
        ),
      )
    ).rows[0]?.c as string;
    const s = await h.ok<{ hasPaymentDetails: boolean }>(h.call('GET', '/settings', h.adminA));
    expect(s.hasPaymentDetails).toBe(false);
    const t = await pdf();
    expect(t).toContain('Pay by the due date at the school office.');
    expect(t).toContain('Office Copy');
    expect(t).not.toContain('Bank Stamp');
  });

  it('only a Super Admin manages entries, and they are checked', async () => {
    const teacher = await h.teacher(h.adminA);
    expect((await h.call('POST', '/org/payment-details', teacher.cookie, BANK)).statusCode).toBe(
      403,
    );
    const noNumber = await h.call('POST', '/org/payment-details', h.adminA, {
      ...BANK,
      accountNo: '',
      iban: '',
    });
    expect(noNumber.statusCode).toBe(400);
    const badIban = await h.call('POST', '/org/payment-details', h.adminA, {
      ...BANK,
      iban: 'nope',
    });
    expect(badIban.statusCode).toBe(400);
    expect(
      (await h.call('POST', '/org/payment-details', h.adminA, { ...NOTE, note: '' })).statusCode,
    ).toBe(400);
  });

  let bank: string;
  let note: string;
  it('the first entry is the default and every voucher prints it', async () => {
    bank = await add(BANK);
    note = await add(NOTE);
    const org = await h.ok<{
      paymentDetails: { id: string; isDefault: boolean; iban: string | null }[];
      institutes: {
        id: string;
        paymentDetailId: string | null;
        campusPayments: { id: string }[];
      }[];
    }>(h.call('GET', '/org', h.adminA));
    expect(org.paymentDetails.map((d) => [d.id, d.isDefault])).toEqual([
      [bank, true],
      [note, false],
    ]);
    expect(org.paymentDetails[0]?.iban).toBe('PK36SCBL0000001123456702');
    expect(org.institutes[0]?.campusPayments.map((c) => c.id)).toContain(campusId);
    expect(
      (await h.ok<{ hasPaymentDetails: boolean }>(h.call('GET', '/settings', h.adminA)))
        .hasPaymentDetails,
    ).toBe(true);
    const t = await pdf();
    expect(t).toContain('Habib Bank Limited');
    expect(t).toContain('Branch: Gulberg (0123)');
    expect(t).toContain('PK36SCBL0000001123456702');
    expect(t).toContain('Bank Copy');
  });

  it('institute, then campus, override the default (campus wins)', async () => {
    await h.ok(assign({ detailId: note }), 204);
    let t = await pdf();
    expect(t).toContain('Pay in cash at the school office');
    expect(t).toContain('Received By');
    expect(t).not.toContain('Habib Bank');

    await h.ok(assign({ campusId, detailId: bank }), 204);
    t = await pdf();
    expect(t).toContain('Habib Bank Limited');

    await h.ok(assign({ campusId, detailId: null }), 204);
    expect(await pdf()).toContain('Pay in cash at the school office');

    // Families see the same entry on their own download.
    const parent = await h.signIn({ email: student.guardianEmail }, student.guardianTemp as string);
    const r = await h.call('GET', `/me/fees/${voucherId}/pdf`, parent);
    expect(r.statusCode).toBe(200);
    expect(await text(r.rawPayload)).toContain('Pay in cash at the school office');
  });

  it('another organization cannot see, use or change these entries', async () => {
    expect(
      (await h.call('POST', `/org/payment-details/${bank}/default`, h.adminB)).statusCode,
    ).toBe(404);
    expect((await h.call('PATCH', `/org/payment-details/${bank}`, h.adminB, BANK)).statusCode).toBe(
      404,
    );
    expect((await assign({ detailId: bank }, h.adminB, h.B.institutionId)).statusCode).toBe(404);
    expect((await assign({ detailId: null }, h.adminB, h.A.institutionId)).statusCode).toBe(404);
    const org = await h.ok<{ paymentDetails: unknown[] }>(h.call('GET', '/org', h.adminB));
    expect(org.paymentDetails).toEqual([]);
  });

  it('the default goes last; a deleted entry sends its places back to the default', async () => {
    const del = await h.call('DELETE', `/org/payment-details/${bank}`, h.adminA);
    expect(del.statusCode).toBe(409);
    expect((del.json() as { code: string }).code).toBe('ORG_DEFAULT_PAYMENT_IN_USE');

    // The campus prints `bank`; the institute points at `note`, turned into another bank.
    await h.ok(assign({ campusId, detailId: bank }), 204);
    await h.ok(
      h.call('PATCH', `/org/payment-details/${note}`, h.adminA, {
        ...BANK,
        bankName: 'Meezan Bank',
      }),
      204,
    );
    await h.ok(h.call('POST', `/org/payment-details/${note}/default`, h.adminA), 204);
    expect(await pdf()).toContain('Habib Bank Limited');
    await h.ok(h.call('DELETE', `/org/payment-details/${bank}`, h.adminA), 204);
    expect(await pdf()).toContain('Meezan Bank');
    await h.ok(h.call('DELETE', `/org/payment-details/${note}`, h.adminA), 204);
    expect(await pdf()).toContain('Pay by the due date at the school office.');
    const audit = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute<{ action: string }>(sql`
        select action from audit_log where institution_id = ${h.A.institutionId}
          and action like 'organization.payment_detail%'`),
    );
    expect(new Set(audit.rows.map((r) => r.action))).toEqual(
      new Set([
        'organization.payment_detail_added',
        'organization.payment_detail_updated',
        'organization.payment_detail_deleted',
        'organization.payment_detail_default',
        'organization.payment_detail_assigned',
      ]),
    );
  });
});
