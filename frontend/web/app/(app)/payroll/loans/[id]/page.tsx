import { notFound } from 'next/navigation';
import { pkr, todayPk } from '../../../../../lib/format';
import { apiGet, can } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { ModalButton } from '../../../modal-button';
import { ActionLink, Card, PageHead, Pill, Table } from '../../../ui';
import { monthLabel, payrollPage } from '../../shared';

export const metadata = { title: 'Loan' };

interface Loan {
  id: string;
  name: string;
  kind: 'loan' | 'advance';
  label: string;
  principalMinor: number;
  installments: number;
  startPeriod: string;
  status: 'active' | 'settled' | 'cancelled';
  reason: string | null;
  schedule: { id: string; seq: number; period: string; amountMinor: number; status: string }[];
  events: {
    id: string;
    kind: 'skip' | 'settle';
    status: 'pending' | 'applied' | 'rejected';
    reason: string;
    decidedNote: string | null;
    requestedBy: string;
    createdAt: string;
  }[];
}

const INSTALLMENT = {
  scheduled: 'To be deducted',
  deducted: 'Deducted',
  skipped: 'Skipped',
  settled: 'Settled early',
} as Record<string, string>;
const EVENT_STATUS = {
  pending: 'Waiting for approval',
  applied: 'Approved',
  rejected: 'Declined',
} as const;

export default async function LoanDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session, blocked } = await payrollPage('payroll:read', 'Loan');
  if (blocked) return blocked;
  const l = await apiGet<Loan>(`/payroll/loans/${id}`);
  if (!l) notFound();
  const manage = can(session, 'payroll:manage') && l.status === 'active';
  const pending = l.events.some((e) => e.status === 'pending');
  const deducted = l.schedule.some((i) => i.status === 'deducted');
  return (
    <div className="stack">
      <PageHead
        title={`${l.kind === 'advance' ? 'Advance' : 'Loan'}: ${l.label}`}
        sub={`${l.name} · ${pkr(l.principalMinor)} in ${l.installments} installments from ${monthLabel(l.startPeriod)}`}
        actions={
          <>
            <Pill tone={l.status === 'active' ? 'warn' : l.status === 'settled' ? 'ok' : undefined}>
              {{ active: 'Active', settled: 'Settled', cancelled: 'Cancelled' }[l.status]}
            </Pill>
            <ActionLink href="/payroll/loans">All loans</ActionLink>
          </>
        }
      />
      {l.reason && <p className="hint">Reason: {l.reason}</p>}
      {manage && !pending && (
        <Card title="Change this loan">
          <p className="hint">
            Skipping a month or settling early is sent for approval before it takes effect.
          </p>
          <div className="row">
            <ModalButton
              label="Settle early"
              title="Settle this loan early"
              icon={null}
              className="btn small secondary"
            >
              <DataForm
                endpoint={`/payroll/loans/${id}/settle`}
                submit="Ask for approval"
                done="Sent for approval."
                fields={[
                  {
                    name: 'mode',
                    label: 'How is the rest paid back',
                    type: 'select',
                    required: true,
                    options: [
                      { value: 'deduct', label: 'Deduct it all from one month’s pay' },
                      { value: 'cash', label: 'The staff member pays it back directly' },
                    ],
                  },
                  {
                    name: 'period',
                    label: 'Month to deduct it in (YYYY-MM, only if deducting)',
                    defaultValue: todayPk().slice(0, 7),
                  },
                  {
                    name: 'method',
                    label: 'How it was paid (only if paid directly)',
                    type: 'select',
                    options: [
                      { value: 'cash', label: 'Cash' },
                      { value: 'bank_transfer', label: 'Bank transfer' },
                      { value: 'cheque', label: 'Cheque' },
                      { value: 'mobile_wallet', label: 'Mobile wallet' },
                      { value: 'other', label: 'Other' },
                    ],
                  },
                  { name: 'paidOn', label: 'Paid on (only if paid directly)', type: 'date' },
                  { name: 'reason', label: 'Reason', required: true, maxLength: 300 },
                ]}
              />
            </ModalButton>
            {!deducted && (
              <ActionButton
                label="Cancel this loan"
                endpoint={`/payroll/loans/${id}/cancel`}
                tone="danger"
                confirm="Cancel this loan? Nothing has been deducted yet, so nothing is owed."
              />
            )}
          </div>
        </Card>
      )}
      {pending && <p className="notice-ok">A change to this loan is waiting for approval.</p>}
      <Table
        title="Installments"
        unit={['installment', 'installments']}
        rows={l.schedule}
        id={(i) => i.id}
        empty="No installments."
        cols={[
          { h: '#', r: (i) => i.seq },
          { h: 'Month', r: (i) => monthLabel(i.period) },
          { h: 'Amount', r: (i) => pkr(i.amountMinor) },
          { h: 'Status', r: (i) => INSTALLMENT[i.status] ?? i.status },
          ...(manage && !pending
            ? [
                {
                  h: '',
                  right: true,
                  r: (i: Loan['schedule'][number]) =>
                    i.status === 'scheduled' ? (
                      <ModalButton
                        label="Skip this month"
                        title={`Skip ${monthLabel(i.period)}`}
                        icon={null}
                        className="btn small secondary"
                      >
                        <DataForm
                          endpoint={`/payroll/loans/${id}/skip`}
                          submit="Ask for approval"
                          done="Sent for approval. The skipped amount is added at the end."
                          extra={{ installmentId: i.id }}
                          fields={[
                            { name: 'reason', label: 'Reason', required: true, maxLength: 300 },
                          ]}
                        />
                      </ModalButton>
                    ) : null,
                },
              ]
            : []),
        ]}
      />
      {l.events.length > 0 && (
        <Card title="Requests to change this loan">
          <Table
            rows={l.events}
            id={(e) => e.id}
            empty=""
            cols={[
              {
                h: 'Request',
                r: (e) => (e.kind === 'skip' ? 'Skip an installment' : 'Settle early'),
              },
              { h: 'By', r: (e) => e.requestedBy },
              { h: 'Reason', r: (e) => e.reason },
              { h: 'Status', r: (e) => EVENT_STATUS[e.status] },
              { h: 'Decision note', r: (e) => e.decidedNote ?? '' },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
