import Link from 'next/link';
import { fmtDate, pkr, todayPk } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { PageHead, Stat, Table } from '../../ui';

export const metadata = { title: 'Finance Reports' };

interface Collection {
  rows: {
    id: string;
    name: string;
    billedMinor: number;
    collectedMinor: number;
    refundedMinor: number;
    netCollectedMinor: number;
    outstandingMinor: number;
  }[];
  totals: {
    billedMinor: number;
    collectedMinor: number;
    refundedMinor: number;
    netCollectedMinor: number;
    outstandingMinor: number;
  };
}
interface DayBook {
  rows: {
    type: string;
    receiptNo: number | null;
    onDate: string;
    studentName: string;
    voucherNo: number;
    amountMinor: number;
    method: string;
    reference: string | null;
    recordedBy: string;
  }[];
  totals: {
    collectedMinor: number;
    refundedMinor: number;
    netMinor: number;
    byMethod: { method: string; amountMinor: number }[];
  };
}
const BY: [string, string][] = [
  ['class', 'By class'],
  ['campus', 'By campus'],
  ['head', 'By fee head'],
];
const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_wallet: 'Mobile wallet',
  cheque: 'Cheque',
  online: 'Online',
  other: 'Other',
};

/** Collection by class, campus or fee head, and the day book of money in and out. */
export default async function Reports({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; by?: string; from?: string; to?: string }>;
}) {
  await requirePermission('finance:read');
  const q = await searchParams;
  const today = todayPk();
  const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '')
    ? (q.from as string)
    : `${today.slice(0, 8)}01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? (q.to as string) : today;
  const view = q.view === 'daybook' ? 'daybook' : 'collection';
  const by = BY.some(([k]) => k === q.by) ? (q.by as string) : 'class';
  const path =
    view === 'daybook'
      ? `/fees/reports/day-book?from=${from}&to=${to}`
      : `/fees/reports/collection?by=${by}&from=${from}&to=${to}`;
  const data = await apiGet<{
    rows: (Collection['rows'][number] & DayBook['rows'][number])[];
    totals: Collection['totals'] & DayBook['totals'];
  }>(path);
  const qs = `from=${from}&to=${to}${view === 'daybook' ? '' : `&by=${by}`}`;
  const tab = (v: string, label: string) => (
    <Link
      className={view === v ? 'btn small' : 'btn small secondary'}
      href={`/finance/reports?view=${v}&${qs}`}
    >
      {label}
    </Link>
  );
  return (
    <div className="stack">
      <PageHead
        title="Finance Reports"
        sub="Money billed, collected, refunded and still owed. Collected and refunded are counted on the day the money moved; billed on the voucher's due date."
        actions={
          <>
            <a className="btn secondary small" href={`/api${path}&format=csv`} download>
              Download CSV
            </a>
            <a className="btn secondary small" href={`/api${path}&format=xlsx`} download>
              Download Excel
            </a>
          </>
        }
      />
      <div className="row">
        {tab('collection', 'Collection')}
        {tab('daybook', 'Day book')}
      </div>
      <form method="get" className="inline-form form card card-body">
        <input type="hidden" name="view" value={view} />
        {view === 'collection' && (
          <label>
            Group by
            <select name="by" defaultValue={by}>
              {BY.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          From
          <DateInput name="from" defaultValue={from} required />
        </label>
        <label>
          To
          <DateInput name="to" defaultValue={to} required />
        </label>
        <button type="submit" className="btn">
          Show
        </button>
      </form>
      {view === 'collection' && data && (
        <>
          <dl className="stats">
            <Stat label="Billed" value={pkr(data.totals.billedMinor)} icon="fees" />
            <Stat
              label="Collected"
              value={pkr(data.totals.collectedMinor)}
              icon="check"
              hue="green"
            />
            <Stat label="Refunded" value={pkr(data.totals.refundedMinor)} icon="fees" hue="blue" />
            <Stat
              label="Outstanding"
              value={pkr(data.totals.outstandingMinor)}
              icon="lock"
              hue="red"
            />
          </dl>
          <Table
            rows={data.rows}
            id={(r) => r.id}
            empty="Nothing in these dates."
            cols={[
              { h: BY.find(([k]) => k === by)?.[1].replace('By ', '') ?? '', r: (r) => r.name },
              { h: 'Billed', r: (r) => pkr(r.billedMinor) },
              { h: 'Collected', r: (r) => pkr(r.collectedMinor) },
              { h: 'Refunded', r: (r) => pkr(r.refundedMinor) },
              { h: 'Net collected', r: (r) => pkr(r.netCollectedMinor) },
              { h: 'Outstanding', r: (r) => pkr(r.outstandingMinor) },
            ]}
          />
        </>
      )}
      {view === 'daybook' && data && (
        <>
          <dl className="stats">
            <Stat
              label="Collected"
              value={pkr(data.totals.collectedMinor)}
              icon="check"
              hue="green"
            />
            <Stat label="Refunded" value={pkr(data.totals.refundedMinor)} icon="fees" hue="blue" />
            <Stat label="Net" value={pkr(data.totals.netMinor)} icon="fees" />
            {data.totals.byMethod.map((m) => (
              <Stat
                key={m.method}
                label={METHOD[m.method] ?? m.method}
                value={pkr(m.amountMinor)}
                icon="fees"
              />
            ))}
          </dl>
          <Table
            rows={data.rows}
            id={(r) =>
              `${r.type}-${r.receiptNo}-${r.onDate}-${r.voucherNo}-${r.amountMinor}-${r.reference ?? ''}`
            }
            empty="No money moved in these dates."
            cols={[
              { h: 'Date', r: (r) => fmtDate(r.onDate) },
              { h: 'Type', r: (r) => (r.type === 'refund' ? 'Refund' : 'Payment') },
              {
                h: 'Receipt',
                r: (r) =>
                  r.receiptNo ? (
                    <Link href={`/fees/receipts/${r.receiptNo}`}>{r.receiptNo}</Link>
                  ) : (
                    '—'
                  ),
              },
              { h: 'Voucher', r: (r) => r.voucherNo },
              { h: 'Student', r: (r) => r.studentName },
              { h: 'Method', r: (r) => METHOD[r.method] ?? r.method },
              {
                h: 'Amount',
                r: (r) => (r.type === 'refund' ? `-${pkr(r.amountMinor)}` : pkr(r.amountMinor)),
              },
              { h: 'By', r: (r) => r.recordedBy },
            ]}
          />
        </>
      )}
    </div>
  );
}
