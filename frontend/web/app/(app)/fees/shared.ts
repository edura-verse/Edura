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
}
export const FEE_STATUS: Record<string, [string, string]> = {
  paid: ['Paid', 'ok'],
  partial: ['Part paid', 'warn'],
  unpaid: ['Unpaid', ''],
  overdue: ['Overdue', 'danger'],
};
