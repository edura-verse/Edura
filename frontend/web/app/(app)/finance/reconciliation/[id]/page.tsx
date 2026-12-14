import Link from 'next/link';
import { fmtDate, pkr } from '../../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../../lib/session';
import { ActionButton } from '../../../kit';
import { PageHead, Pill, Table } from '../../../ui';

export const metadata = { title: 'Statement matches' };

interface Line {
  id: string;
  lineNo: number;
  postedOn: string;
  description: string;
  creditMinor: number;
  status: string;
  matchedBy: string | null;
  candidateCount: number;
  payment: { voucherNo: number; studentName: string; receivedOn: string; receiptNo: number } | null;
}
interface Page {
  id: string;
  filename: string;
  counts: Record<string, number>;
  page: number;
  pageSize: number;
  rows: Line[];
}
const STATUS: [string, string, 'ok' | 'warn' | undefined][] = [
  ['suggested', 'Suggested', 'warn'],
  ['ambiguous', 'More than one fit', 'warn'],
  ['unmatched', 'No payment found', undefined],
  ['confirmed', 'Confirmed', 'ok'],
  ['ignored', 'Set aside', undefined],
];
const WAY: Record<string, string> = {
  voucher_no: 'voucher number',
  amount_date: 'amount and date',
};
const SIZE = 100;

export default async function StatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const s = await requirePermission('finance:read');
  const { id } = await params;
  const q = await searchParams;
  const page = Math.max(1, Number(q.page) || 1);
  const status = STATUS.some(([k]) => k === q.status) ? q.status : undefined;
  const d = await apiGet<Page>(
    `/fees/reconciliation/statements/${id}?pageSize=${SIZE}&page=${page}${status ? `&status=${status}` : ''}`,
  );
  if (!d) return <p className="empty-state">That statement was not found.</p>;
  const manage = can(s, 'finance:manage');
  const total = status
    ? (d.counts[status] ?? 0)
    : Object.values(d.counts).reduce((a, b) => a + b, 0);
  const href = (st: string | undefined, p = 1) =>
    `/finance/reconciliation/${id}?${st ? `status=${st}&` : ''}page=${p}`;
  return (
    <div className="stack">
      <PageHead
        title={d.filename}
        sub="Check each suggestion before confirming it. A confirmed line is a record that the bank received that payment."
      />
      <div className="row">
        <Link className={status ? 'btn small secondary' : 'btn small'} href={href(undefined)}>
          All
        </Link>
        {STATUS.map(([k, label]) => (
          <Link
            key={k}
            className={status === k ? 'btn small' : 'btn small secondary'}
            href={href(k)}
          >
            {label} ({d.counts[k] ?? 0})
          </Link>
        ))}
      </div>
      <Table
        rows={d.rows}
        id={(r) => r.id}
        empty="No lines here."
        cols={[
          { h: 'Line', r: (r) => r.lineNo },
          { h: 'Date', r: (r) => fmtDate(r.postedOn) },
          { h: 'Narration', r: (r) => r.description },
          { h: 'Received', r: (r) => pkr(r.creditMinor) },
          {
            h: 'Matched payment',
            r: (r) =>
              r.payment ? (
                <>
                  Voucher {r.payment.voucherNo} · {r.payment.studentName}
                  <small className="block muted">
                    receipt {r.payment.receiptNo}, received {fmtDate(r.payment.receivedOn)}
                    {r.matchedBy ? `, matched by ${WAY[r.matchedBy] ?? r.matchedBy}` : ''}
                  </small>
                </>
              ) : r.candidateCount > 1 ? (
                `${r.candidateCount} payments of this amount`
              ) : (
                '—'
              ),
          },
          {
            h: 'Status',
            r: (r) => {
              const st = STATUS.find(([k]) => k === r.status);
              return <Pill tone={st?.[2]}>{st?.[1] ?? r.status}</Pill>;
            },
          },
          ...(manage
            ? [
                {
                  h: '',
                  right: true,
                  r: (r: Line) =>
                    r.status === 'suggested' ||
                    r.status === 'ambiguous' ||
                    r.status === 'unmatched' ? (
                      <span className="row">
                        {r.status === 'suggested' && (
                          <ActionButton
                            label="Confirm"
                            endpoint={`/fees/reconciliation/lines/${r.id}/confirm`}
                          />
                        )}
                        {r.status !== 'suggested' && (
                          <Link
                            className="btn small secondary"
                            href={`/finance/reconciliation/lines/${r.id}`}
                          >
                            Choose payment
                          </Link>
                        )}
                        <ActionButton
                          label="Set aside"
                          endpoint={`/fees/reconciliation/lines/${r.id}/ignore`}
                          confirm="Set this line aside? It is not a fee payment, or the suggestion is wrong."
                        />
                      </span>
                    ) : null,
                },
              ]
            : []),
        ]}
      />
      {total > SIZE && (
        <p className="row">
          {page > 1 && <Link href={href(status, page - 1)}>Previous</Link>}
          <span className="muted">
            Page {page} of {Math.ceil(total / SIZE)}
          </span>
          {page * SIZE < total && <Link href={href(status, page + 1)}>Next</Link>}
        </p>
      )}
    </div>
  );
}
