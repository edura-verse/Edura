// Shared by the quotes list and quote page (school side).
export interface Quote {
  id: string;
  label: string;
  status: 'awaiting_owner' | 'submitted' | 'returned' | 'approved';
  campus: string;
  createdAt: string;
  createdBy: string;
  pricedOn: string;
  students: number;
  perStudentMinor: number;
  totalMinor: number;
  returnedReason: string | null;
  returnedBy: string | null;
  paymentReference: string | null;
}

export const QUOTE_STATUS: Record<Quote['status'], { text: string; tone: string }> = {
  awaiting_owner: { text: 'Waiting for super admin', tone: 'warn' },
  submitted: { text: 'With Edura: waiting for payment', tone: 'warn' },
  returned: { text: 'Returned', tone: 'danger' },
  approved: { text: 'Approved: students active', tone: 'ok' },
};
