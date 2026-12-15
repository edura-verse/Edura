export interface OpenVoucher {
  id: string;
  dueOn: string;
  voucherNo: number;
  balanceMinor: number;
}

/**
 * Spreads one payment over a student's open vouchers, oldest due date first (then lowest voucher
 * number). Returns null when the amount is more than everything owed: an excess is refused, never
 * kept as credit.
 */
export function allocate(
  amountMinor: number,
  open: OpenVoucher[],
): { voucherId: string; amountMinor: number }[] | null {
  const sorted = [...open]
    .filter((v) => v.balanceMinor > 0)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.voucherNo - b.voucherNo);
  let left = amountMinor;
  const out: { voucherId: string; amountMinor: number }[] = [];
  for (const v of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, v.balanceMinor);
    out.push({ voucherId: v.id, amountMinor: take });
    left -= take;
  }
  return left > 0 ? null : out;
}

export type AgingBucket = '0-30' | '31-60' | '61-90' | '90+';
export const AGING_BUCKETS: AgingBucket[] = ['0-30', '31-60', '61-90', '90+'];

/** Which aging bucket a voucher belongs in, by how many days past its due date it is (at least 1). */
export const agingBucket = (daysOverdue: number): AgingBucket =>
  daysOverdue <= 30 ? '0-30' : daysOverdue <= 60 ? '31-60' : daysOverdue <= 90 ? '61-90' : '90+';
