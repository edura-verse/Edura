export interface Invoice {
  id: string;
  invoiceNo: string;
  institute: string;
  period: string;
  dueOn: string;
  totalMinor: number;
  adjustmentsMinor: number;
  paidMinor: number;
  owedMinor: number;
  status: 'open' | 'part_paid' | 'paid' | 'void';
}
export const STATUS: Record<Invoice['status'], { label: string; tone?: 'ok' | 'warn' | 'danger' }> =
  {
    open: { label: 'Open', tone: 'warn' },
    part_paid: { label: 'Part paid', tone: 'warn' },
    paid: { label: 'Paid', tone: 'ok' },
    void: { label: 'Voided', tone: 'danger' },
  };
