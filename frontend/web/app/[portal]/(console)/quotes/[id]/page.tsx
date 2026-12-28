import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr } from '../../../../../lib/format';
import { PORTAL_PATH, type PortalQuote, portalGet } from '../../../../../lib/portal';
import { QuoteActions } from './quote-actions';

export const metadata = { title: 'Quote · Edura internal' };

interface Line {
  userId: string;
  name: string;
  username: string | null;
  className: string | null;
  rollNo: string | null;
  guardians: { name: string; email: string | null }[];
}

export default async function QuoteDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = await portalGet<PortalQuote & { lines: Line[] }>(`/quotes/${encodeURIComponent(id)}`);
  if (!q) notFound();
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>
            {q.label} · {pkr(q.totalMinor)}
          </h1>
          <p>
            {q.institution} ({q.schoolCode}) · {q.campus} · posted by {q.createdBy} on{' '}
            {fmtDate(q.createdAt.slice(0, 10))}
          </p>
        </div>
        <Link className="btn secondary" href={`/${PORTAL_PATH}/quotes`}>
          Back
        </Link>
      </div>
      <dl className="stats">
        <div className="stat">
          <dt>Students</dt>
          <dd>{q.students}</dd>
        </div>
        <div className="stat">
          <dt>Per student</dt>
          <dd>{pkr(q.perStudentMinor)}</dd>
        </div>
        <div className="stat">
          <dt>Total to receive</dt>
          <dd>{pkr(q.totalMinor)}</dd>
        </div>
      </dl>
      <p className="muted">
        PKR 20 enrolment + the monthly PKR 30 for the rest of the month, priced on{' '}
        {fmtDate(q.pricedOn)}. The organization uploads its proof of payment here, or sends a
        screenshot with <strong>{q.label}</strong>.
      </p>
      {q.proofAt && (
        <p className="notice">
          Proof of payment uploaded {fmtDate(q.proofAt.slice(0, 10))} ·{' '}
          <a href={`/${PORTAL_PATH}/api/quotes/${q.id}/proof`} target="_blank" rel="noreferrer">
            View
          </a>
        </p>
      )}
      {q.status === 'approved' ? (
        <p className="notice">
          Approved {q.decidedAt ? fmtDate(q.decidedAt.slice(0, 10)) : ''} · payment reference{' '}
          <strong>{q.paymentReference}</strong>. The students and guardians are active.
        </p>
      ) : q.status === 'returned' ? (
        <p className="notice">Returned to the organization: {q.returnedReason}</p>
      ) : null}
      {q.status !== 'approved' && (
        <QuoteActions slug={PORTAL_PATH} id={q.id} canDecide={q.status === 'submitted'} />
      )}
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Class</th>
                <th>Guardian</th>
              </tr>
            </thead>
            <tbody>
              {q.lines.map((l) => (
                <tr key={l.userId}>
                  <td className="cell-stack">
                    <span>{l.name}</span>
                    {l.username && <small>@{l.username}</small>}
                  </td>
                  <td>
                    {l.className ?? '—'}
                    {l.rollNo ? ` · roll ${l.rollNo}` : ''}
                  </td>
                  <td className="cell-stack">
                    {l.guardians.map((g) => (
                      <span key={`${g.email}${g.name}`}>
                        {g.name}
                        {g.email ? <small> {g.email}</small> : null}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
