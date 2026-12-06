import { pkr } from '../../../lib/format';

export interface LateFee {
  mode: 'once' | 'day' | 'week' | 'month';
  amountMinor: number;
}
export interface Voucher {
  id: string;
  title: string;
  amountMinor: number;
  grossMinor?: number;
  adjustmentsMinor?: number;
  paidMinor: number;
  balanceMinor: number;
  dueOn: string;
  studentName: string;
  status: 'paid' | 'overdue' | 'partial' | 'unpaid';
  baseMinor: number;
  charges: { label: string; amountMinor: number }[];
  lateFee: LateFee | null;
  lateFeeChargedMinor: number;
}
export const lateRule = (l: LateFee) =>
  l.mode === 'once'
    ? `${pkr(l.amountMinor)} once, if paid after the due date`
    : `${pkr(l.amountMinor)} per ${l.mode} late`;

/** What a voucher is made of: its own amount, each extra charge, the late fee, other adjustments. */
export function voucherLines(v: Voucher): [string, number][] {
  const other = (v.adjustmentsMinor ?? 0) - v.lateFeeChargedMinor;
  return [
    [v.title, v.baseMinor] as [string, number],
    ...v.charges.map((c) => [c.label, c.amountMinor] as [string, number]),
    ...(v.lateFeeChargedMinor ? [['Late fee', v.lateFeeChargedMinor] as [string, number]] : []),
    ...(other ? [['Scholarships, discounts and adjustments', other] as [string, number]] : []),
  ];
}
export const FEE_STATUS: Record<string, [string, string]> = {
  paid: ['Paid', 'ok'],
  partial: ['Part paid', 'warn'],
  unpaid: ['Unpaid', ''],
  overdue: ['Overdue', 'danger'],
};
