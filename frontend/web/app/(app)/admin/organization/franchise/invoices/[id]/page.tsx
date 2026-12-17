import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { fmtDate, fmtDateTime, pkr, todayPk } from '../../../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../../../lib/session';
import { ActionButton, DataForm } from '../../../../../kit';
import { PageHead, Pill, Table } from '../../../../../ui';
import { OrgTabs } from '../../../head-office';
import { type Invoice, STATUS } from '../../shared';

export const metadata = { title: 'Franchise invoice' };

interface Detail extends Invoice {
  collectedMinor: number;
  activeStudents: number;
  royaltyBps: number;
  perStudentMinor: number;
  royaltyMinor: number;
  studentFeeMinor: number;
  voidReason: string | null;
  adjustments: { id: string; amountMinor: number; reason: string; createdAt: string }[];
  payments: {
    id: string;
    amountMinor: number;
    receivedOn: string;
    method: string;
    reference: string | null;
  }[];
}
const METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'other', label: 'Other' },
];

/** os-s10: one invoice, its payments and adjustments. Nothing is edited or deleted; a mistake is a new line or a void. */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('org:reports');
  const inv = await apiGet<Detail>(`/org/franchise/invoices/${(await params).id}`);
  if (!inv) notFound();
  const st = STATUS[inv.status];
  const live = inv.status !== 'void';
  return (
    <div className="stack">
      <PageHead
        title={`Invoice ${inv.invoiceNo}`}
        sub={`${inv.institute}, ${inv.period}. Due ${fmtDate(inv.dueOn)}.`}
        actions={<Pill tone={st.tone}>{st.label}</Pill>}
      />
      <OrgTabs active="/admin/organization/franchise" />
      <section className="card card-body">
        <dl className="kv">
          <dt>Fees the institute collected</dt>
          <dd>{pkr(inv.collectedMinor)}</dd>
          <dt>Share ({(inv.royaltyBps / 100).toFixed(2)}%)</dt>
          <dd>{pkr(inv.royaltyMinor)}</dd>
          <dt>
            Active students ({inv.activeStudents}) at {pkr(inv.perStudentMinor)}
          </dt>
          <dd>{pkr(inv.studentFeeMinor)}</dd>
          <dt>Invoiced</dt>
          <dd>{pkr(inv.totalMinor)}</dd>
          <dt>Adjustments</dt>
          <dd>{pkr(inv.adjustmentsMinor)}</dd>
          <dt>Received</dt>
          <dd>{pkr(inv.paidMinor)}</dd>
          <dt>
            <strong>Still owed</strong>
          </dt>
          <dd>
            <strong>{pkr(inv.owedMinor)}</strong>
          </dd>
          {inv.voidReason && (
            <>
              <dt>Voided because</dt>
              <dd>{inv.voidReason}</dd>
            </>
          )}
        </dl>
      </section>
      <Table
        title="Payments received"
        unit={['payment', 'payments']}
        rows={inv.payments}
        id={(r) => r.id}
        empty="No payment yet."
        cols={[
          { h: 'Received on', r: (r) => fmtDate(r.receivedOn) },
          { h: 'Method', r: (r) => METHODS.find((m) => m.value === r.method)?.label ?? r.method },
          { h: 'Reference', r: (r) => r.reference ?? '—' },
          { h: 'Amount', r: (r) => pkr(r.amountMinor), right: true },
        ]}
      />
      <Table
        title="Adjustments"
        unit={['adjustment', 'adjustments']}
        rows={inv.adjustments}
        id={(r) => r.id}
        empty="No adjustment."
        cols={[
          { h: 'Made', r: (r) => fmtDateTime(r.createdAt) },
          { h: 'Reason', r: (r) => r.reason },
          { h: 'Amount', r: (r) => pkr(r.amountMinor), right: true },
        ]}
      />
      {live && (
        <div className="stack-sm narrow-page">
          <h2>Record a payment</h2>
          <DataForm
            endpoint={`/org/franchise/invoices/${inv.id}/payments`}
            submit="Record payment"
            done="Payment recorded."
            // A new key on every render of the page: a double click repeats one payment, a later payment is a new one.
            extra={{ idempotencyKey: randomUUID() }}
            fields={[
              {
                name: 'amountMinor',
                label: 'Amount (rupees)',
                type: 'number',
                money: true,
                required: true,
                min: 0.01,
                max: inv.owedMinor / 100,
                step: '0.01',
                hint: `Up to ${pkr(inv.owedMinor)}, what is still owed.`,
              },
              {
                name: 'receivedOn',
                label: 'Received on',
                type: 'date',
                required: true,
                defaultValue: todayPk(),
              },
              { name: 'method', label: 'Method', type: 'select', required: true, options: METHODS },
              {
                name: 'reference',
                label: 'Reference (optional)',
                maxLength: 80,
                placeholder: 'Cheque or transfer number',
              },
            ]}
          />
          <h2>Adjust the amount</h2>
          <DataForm
            endpoint={`/org/franchise/invoices/${inv.id}/adjustments`}
            submit="Add adjustment"
            done="Adjustment added."
            extra={{ idempotencyKey: randomUUID() }}
            fields={[
              {
                name: 'amountMinor',
                label: 'Amount (rupees)',
                type: 'number',
                money: true,
                required: true,
                step: '0.01',
                hint: 'Use a minus sign to reduce what is owed (a credit), for example -500.',
              },
              { name: 'reason', label: 'Reason', required: true, maxLength: 300 },
            ]}
          />
          {inv.paidMinor === 0 && (
            <>
              <h2>Void this invoice</h2>
              <p className="hint">
                Use this if it was issued by mistake. The number stays on record, marked voided, and
                that month can then be invoiced again. An invoice that has a payment cannot be
                voided.
              </p>
              <VoidForm id={inv.id} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function VoidForm({ id }: { id: string }) {
  return (
    <DataForm
      endpoint={`/org/franchise/invoices/${id}/void`}
      submit="Void invoice"
      done="Invoice voided."
      fields={[{ name: 'reason', label: 'Reason', required: true, maxLength: 300 }]}
    />
  );
}
