import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { MAX_MINOR } from './late-fees.js';

export type AdjustmentKind =
  | 'scholarship'
  | 'discount'
  | 'sibling_discount'
  | 'concession'
  | 'waiver'
  | 'late_fee'
  | 'custom'
  | 'installment_split';

/** Reductions are stored negative and charges positive, whatever sign the caller typed. */
export const signed = (k: AdjustmentKind, amount: number) =>
  k === 'late_fee' ? Math.abs(amount) : k === 'custom' ? amount : -Math.abs(amount);

/**
 * Writes one fee_adjustments row, in the caller's transaction. The voucher is locked, a reduction
 * may not take it below what has been received (that needs a refund first), and a repeat of an
 * idempotency key returns the first adjustment.
 */
export async function applyAdjustment(
  tx: Tx,
  who: { institutionId: string; userId: string },
  i: {
    voucherId: string;
    kind: AdjustmentKind;
    delta: number;
    reason: string;
    idempotencyKey?: string;
  },
) {
  if (i.idempotencyKey) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`fee-adjust:${who.institutionId}:${i.idempotencyKey}`}, 0))`,
    );
    const [old] = (
      await tx.execute<{ id: string; voucher_id: string; amount_minor: number }>(
        sql`select id, voucher_id, amount_minor from fee_adjustments where idempotency_key = ${i.idempotencyKey}`,
      )
    ).rows;
    if (old) {
      if (old.voucher_id !== i.voucherId || old.amount_minor !== i.delta)
        throw new AppError('RESOURCE_CONFLICT');
      const [b] = (
        await tx.execute<{ net: number }>(
          sql`select net_minor as net from fee_voucher_balances where id = ${i.voucherId}`,
        )
      ).rows;
      return {
        id: old.id,
        netMinor: b?.net ?? 0,
        voucherNo: 0,
        studentUserId: '',
        netBefore: 0,
        replay: true,
      };
    }
  }
  await tx.execute(sql`select 1 from fee_vouchers where id = ${i.voucherId} for update`);
  const [v] = (
    await tx.execute<{
      net: number;
      paid: number;
      voucher_no: number;
      student_user_id: string;
      campus_id: string;
    }>(sql`
      select b.net_minor as net, b.paid_minor as paid, b.student_user_id, v.voucher_no, v.campus_id
      from fee_voucher_balances b join fee_vouchers v on v.id = b.id where b.id = ${i.voucherId}`)
  ).rows;
  if (!v) throw new AppError('RESOURCE_NOT_FOUND');
  // A reduction may not take the voucher below what has already been received (that would need a refund).
  if (v.net + i.delta < Math.max(v.paid, 0) || v.net + i.delta < 0)
    throw new AppError('FEE_ADJUSTMENT_EXCEEDS');
  if (v.net + i.delta > MAX_MINOR)
    throw new AppError('VALIDATION_FAILED', [
      { path: 'amountMinor', message: 'would take the voucher above PKR 21,474,836.47' },
    ]);
  const [row] = (
    await tx.execute<{ id: string }>(sql`
      insert into fee_adjustments (institution_id, campus_id, voucher_id, kind, amount_minor, reason, authorized_by, idempotency_key)
      values (${who.institutionId}, ${v.campus_id}, ${i.voucherId}, ${i.kind}, ${i.delta}, ${i.reason}, ${who.userId}, ${i.idempotencyKey ?? null})
      returning id`)
  ).rows;
  return {
    id: row?.id as string,
    netMinor: v.net + i.delta,
    voucherNo: v.voucher_no,
    studentUserId: v.student_user_id,
    netBefore: v.net,
    replay: false,
  };
}
