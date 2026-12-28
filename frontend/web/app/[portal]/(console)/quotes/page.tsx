import Link from 'next/link';
import { redirect } from 'next/navigation';
import { fmtDate, pkr } from '../../../../lib/format';
import { PORTAL_PATH, type PortalQuote, portalGet } from '../../../../lib/portal';

export const metadata = { title: 'Quotes · Edura internal' };

const STATUS: Record<string, string> = {
  submitted: 'Waiting for payment check',
  approved: 'Approved',
  returned: 'Returned to organization',
};
const FILTERS = [
  ['', 'All'],
  ['submitted', 'Waiting'],
  ['approved', 'Approved'],
  ['returned', 'Returned'],
] as const;

export default async function PortalQuotes({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status = '' } = await searchParams;
  const quotes = await portalGet<PortalQuote[]>(
    `/quotes${status ? `?status=${encodeURIComponent(status)}` : ''}`,
  );
  if (!quotes) redirect(`/${PORTAL_PATH}`);
  const base = `/${PORTAL_PATH}/quotes`;
  const waiting = quotes.filter((q) => q.status === 'submitted');
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Quotes</h1>
        <p>
          Student orders forwarded by organizations' super admins.{' '}
          {waiting.length > 0 && (
            <strong>
              {waiting.length} waiting ({pkr(waiting.reduce((n, q) => n + q.totalMinor, 0))}).
            </strong>
          )}
        </p>
      </div>
      <nav className="seg-row" aria-label="Filter">
        {FILTERS.map(([v, l]) => (
          <Link
            key={v}
            className={status === v ? 'btn small' : 'btn small secondary'}
            href={v ? `${base}?status=${v}` : base}
          >
            {l}
          </Link>
        ))}
      </nav>
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Quote</th>
                <th>Organization</th>
                <th>Students</th>
                <th>Total</th>
                <th>Status</th>
                <th>Posted</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td>
                    <Link href={`${base}/${q.id}`}>
                      <strong>{q.label}</strong>
                    </Link>
                  </td>
                  <td className="cell-stack">
                    <span>{q.institution}</span>
                    <small>
                      {q.schoolCode} · {q.campus}
                    </small>
                  </td>
                  <td>{q.students}</td>
                  <td>{pkr(q.totalMinor)}</td>
                  <td>
                    <span className={q.status === 'approved' ? 'status ok' : 'status warn'}>
                      {STATUS[q.status] ?? q.status}
                    </span>
                  </td>
                  <td>{fmtDate(q.createdAt.slice(0, 10))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {quotes.length === 0 && <p className="empty-state">No quotes here.</p>}
        </div>
      </section>
    </div>
  );
}
