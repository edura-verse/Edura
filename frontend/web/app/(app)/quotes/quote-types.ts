// Shared by the quotes list and quote page (school side).
export interface Quote {
  id: string;
  /** A plan upgrade is a quote too: its code is what the school pays against. */
  kind: 'students' | 'plan_upgrade';
  plan: {
    to: string | null;
    from: string | null;
    headcount: { students: number; teachers: number } | null;
  } | null;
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
