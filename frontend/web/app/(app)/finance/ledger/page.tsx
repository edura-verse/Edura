import { fmtDate, pkr, todayPk } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { ActionButton, DataForm } from '../../kit';
import { PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Income & Expenses' };

interface L {
  id: string;
  kind: string;
  category: string;
  amountMinor: number;
  onDate: string;
  reference: string | null;
  note: string | null;
  recordedBy: string;
  voided: boolean;
  voidReason: string | null;
}
const INCOME = ['Donations', 'Admission fees', 'Other income'];
const EXPENSE = ['Salaries', 'Utilities', 'Rent', 'Maintenance', 'Supplies', 'Other expenses'];

export default async function Ledger({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; kind?: string }>;
}) {
  const s = await requirePermission('finance:read');
  const sp = await searchParams;
  const q = new URLSearchParams(
    Object.entries(sp).filter(([, v]) => v) as [string, string][],
  ).toString();
  const rows = (await apiGet<L[]>(`/finance/ledger?${q}`)) ?? [];
  const live = rows.filter((r) => !r.voided);
  const inc = live.filter((r) => r.kind === 'income').reduce((n, r) => n + r.amountMinor, 0);
  const manage = can(s, 'finance:manage');
  const exp = live.filter((r) => r.kind === 'expense').reduce((n, r) => n + r.amountMinor, 0);
  return (
    <div className="stack">
      <PageHead
        title="Income & Expenses"
        sub="The organization's own money in and out. Entries are never deleted; a mistake is voided with a reason."
        actions={
          <a className="btn secondary" href={`/api/finance/ledger/export?${q}`}>
            Download CSV
          </a>
        }
      />
      <form method="get" className="inline-form form card card-body">
        <label>
          From
          <DateInput name="from" defaultValue={sp.from} />
        </label>
        <label>
          To
          <DateInput name="to" defaultValue={sp.to} />
        </label>
        <label>
          Type
          <select name="kind" defaultValue={sp.kind ?? ''}>
            <option value="">All</option>
            <option value="income">Income</option>
            <option value="expense">Expenses</option>
          </select>
        </label>
        <button className="btn" type="submit">
          Filter
        </button>
      </form>
      <p>
        Income <strong>{pkr(inc)}</strong> · Expenses <strong>{pkr(exp)}</strong> · Net{' '}
        <strong>{pkr(inc - exp)}</strong>
      </p>
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Entries"
          unit={['entry', 'entries']}
          rows={rows}
          id={(r) => r.id}
          empty="No entries for this filter."
          cols={[
            { h: 'Date', r: (r) => fmtDate(r.onDate) },
            {
              h: 'Type',
              r: (r) => <Pill tone={r.kind === 'income' ? 'ok' : 'warn'}>{r.kind}</Pill>,
            },
            { h: 'Category', r: (r) => r.category },
            {
              h: 'Amount',
              r: (r) => (r.voided ? <s>{pkr(r.amountMinor)}</s> : pkr(r.amountMinor)),
            },
            { h: 'Reference', r: (r) => r.reference ?? '—' },
            { h: 'Note', r: (r) => (r.voided ? `Voided: ${r.voidReason}` : (r.note ?? '')) },
            { h: 'By', r: (r) => r.recordedBy },
            ...(manage
              ? [{ h: '', right: true, r: (r: L) => (r.voided ? null : <VoidForm id={r.id} />) }]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="fees" title="Add an entry" sub="Income or expense">
              <DataForm
                endpoint="/finance/ledger"
                campus="shared"
                submit="Save entry"
                fields={[
                  {
                    name: 'kind',
                    label: 'Type',
                    type: 'select',
                    required: true,
                    options: [
                      { value: 'income', label: 'Income' },
                      { value: 'expense', label: 'Expense' },
                    ],
                  },
                  {
                    name: 'category',
                    label: 'Category',
                    required: true,
                    hint: `e.g. ${[...INCOME, ...EXPENSE].join(', ')}`,
                  },
                  {
                    name: 'amountMinor',
                    label: 'Amount (PKR)',
                    type: 'number',
                    money: true,
                    required: true,
                    min: 1,
                  },
                  {
                    name: 'onDate',
                    label: 'Date',
                    type: 'date',
                    required: true,
                    defaultValue: todayPk(),
                  },
                  { name: 'reference', label: 'Payment reference / voucher no.', maxLength: 100 },
                  {
                    name: 'attachmentRef',
                    label: 'Attachment (link or file reference)',
                    maxLength: 300,
                  },
                  { name: 'note', label: 'Note', type: 'textarea', maxLength: 500 },
                ]}
              />
            </SideCard>
          </div>
        )}
      </div>
    </div>
  );
}

function VoidForm({ id }: { id: string }) {
  return (
    <ActionButton
      label="Void"
      tone="danger"
      endpoint={`/finance/ledger/${id}/void`}
      body={{ reason: 'Entered by mistake' }}
      confirm="Void this entry (reason: entered by mistake)? It stays visible but is left out of totals."
    />
  );
}
