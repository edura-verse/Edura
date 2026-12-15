import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { emitEvent } from '../../integrations/application/webhooks.js';

export interface Allocation {
  voucherId: string;
  amountMinor: number;
}

export interface Received {
  receiptId: string;
  receiptNo: number;
  totalMinor: number;
  payments: { id: string; voucherId: string; amountMinor: number }[];
  /** True when the idempotency key had been used before: nothing new was written. */
  replay: boolean;
}

export { inList };

/** The next receipt number of an institute: no gaps, rolled back together with the receipt. */
export async function nextReceiptNo(tx: Tx, institutionId: string): Promise<number> {
  const [r] = (
    await tx.execute<{ n: number }>(sql`
      insert into fee_settings (institution_id, last_receipt_no) values (${institutionId}, 1)
      on conflict (institution_id) do update set last_receipt_no = fee_settings.last_receipt_no + 1, updated_at = now()
      returning last_receipt_no as n`)
  ).rows;
  return r?.n as number;
}

/**
 * The receipt an idempotency key already made, or null. Two requests with one key queue on the lock,
 * so the second one always finds the first one's receipt.
 */
export async function receiptByKey(
  tx: Tx,
  who: { institutionId: string },
  key: string,
): Promise<(Received & { studentUserId: string }) | null> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`fee-receipt:${who.institutionId}:${key}`}, 0))`,
  );
  const [old] = (
    await tx.execute<{
      id: string;
      receipt_no: number;
      total_minor: number;
      student_user_id: string;
    }>(
      sql`select id, receipt_no, total_minor, student_user_id from fee_receipts where idempotency_key = ${key}`,
    )
  ).rows;
  if (!old) return null;
  const ps = (
    await tx.execute<{ id: string; voucher_id: string; amount_minor: number }>(
      sql`select id, voucher_id, amount_minor from fee_payments where receipt_id = ${old.id} order by recorded_at, id`,
    )
  ).rows;
  return {
    receiptId: old.id,
    receiptNo: old.receipt_no,
    totalMinor: old.total_minor,
    studentUserId: old.student_user_id,
    payments: ps.map((p) => ({ id: p.id, voucherId: p.voucher_id, amountMinor: p.amount_minor })),
    replay: true,
  };
}

/**
 * Records money received for one student: one receipt, one payment row per voucher, all in the
 * caller's transaction. Vouchers are locked in id order (no deadlocks), each amount must fit what is
 * still owed, and a repeat of an idempotency key returns the first result instead of paying twice.
 */
export async function recordPayments(
  tx: Tx,
  who: { institutionId: string; userId: string },
  input: {
    studentUserId: string;
    allocations: Allocation[];
    receivedOn: string;
    method: string;
    reference?: string | null;
    source: 'counter' | 'online';
    idempotencyKey?: string;
  },
): Promise<Received> {
  const total = input.allocations.reduce((n, x) => n + x.amountMinor, 0);
  if (input.idempotencyKey) {
    const old = await receiptByKey(tx, who, input.idempotencyKey);
    if (old) {
      if (old.studentUserId !== input.studentUserId || old.totalMinor !== total)
        throw new AppError('RESOURCE_CONFLICT');
      return old;
    }
  }
  const ids = [...new Set(input.allocations.map((x) => x.voucherId))].sort();
  if (!ids.length || ids.length !== input.allocations.length)
    throw new AppError('VALIDATION_FAILED');
  const vouchers = (
    await tx.execute<{
      id: string;
      student_user_id: string;
      campus_id: string;
      voucher_no: number;
    }>(
      sql`select id, student_user_id, campus_id, voucher_no from fee_vouchers where id in (${inList(ids)}) order by id for update`,
    )
  ).rows;
  if (
    vouchers.length !== ids.length ||
    vouchers.some((v) => v.student_user_id !== input.studentUserId)
  )
    throw new AppError('RESOURCE_NOT_FOUND');
  const balance = new Map(
    (
      await tx.execute<{ id: string; balance_minor: number }>(
        sql`select id, balance_minor from fee_voucher_balances where id in (${inList(ids)})`,
      )
    ).rows.map((b) => [b.id, b.balance_minor]),
  );
  for (const x of input.allocations)
    if (x.amountMinor > (balance.get(x.voucherId) ?? 0)) throw new AppError('FEE_OVERPAYMENT');
  const campusId = vouchers[0]?.campus_id as string;
  const receiptNo = await nextReceiptNo(tx, who.institutionId);
  const [receipt] = (
    await tx.execute<{ id: string }>(sql`
      insert into fee_receipts (institution_id, campus_id, receipt_no, student_user_id, total_minor, received_on,
        method, reference, source, recorded_by, idempotency_key)
      values (${who.institutionId}, ${campusId}, ${receiptNo}, ${input.studentUserId}, ${total}, ${input.receivedOn}::date,
        ${input.method}, ${input.reference || null}, ${input.source}, ${who.userId}, ${input.idempotencyKey ?? null})
      returning id`)
  ).rows;
  const payments: Received['payments'] = [];
  for (const [i, x] of input.allocations.entries()) {
    const v = vouchers.find((y) => y.id === x.voucherId);
    const [p] = (
      await tx.execute<{ id: string }>(sql`
        insert into fee_payments (institution_id, campus_id, voucher_id, amount_minor, received_on, method, reference,
          recorded_by, receipt_id, idempotency_key)
        values (${who.institutionId}, ${v?.campus_id}, ${x.voucherId}, ${x.amountMinor}, ${input.receivedOn}::date,
          ${input.method}, ${input.reference || null}, ${who.userId}, ${receipt?.id}, ${i === 0 ? (input.idempotencyKey ?? null) : null})
        returning id`)
    ).rows;
    payments.push({ id: p?.id as string, voucherId: x.voucherId, amountMinor: x.amountMinor });
    await recordAudit(tx, {
      institutionId: who.institutionId,
      actorUserId: who.userId,
      action: 'fees.payment_recorded',
      entityType: 'fee_voucher',
      entityId: x.voucherId,
      meta: {
        amountMinor: x.amountMinor,
        method: input.method,
        voucherNo: v?.voucher_no,
        receiptNo,
        source: input.source,
      },
    });
    await emitEvent(tx, who.institutionId, 'payment.recorded', {
      id: p?.id,
      voucherId: x.voucherId,
      amountMinor: x.amountMinor,
    });
  }
  return {
    receiptId: receipt?.id as string,
    receiptNo,
    totalMinor: total,
    payments,
    replay: false,
  };
}
