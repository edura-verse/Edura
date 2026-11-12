import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { Card, PageHead, Tel } from '../../ui';
import { QUOTE_STATUS, type Quote } from '../quote-types';
import { DeleteQuote, OwnerDecision } from './quote-controls';

export const metadata = { title: 'Quote' };

interface Detail extends Quote {
  lines: {
    userId: string;
    name: string;
    username: string | null;
    className: string | null;
    rollNo: string | null;
    guardians: { name: string; email: string | null }[];
  }[];
  /** Only for the super admin, once the quote is with Edura. */
  payment: { contact: string | null; instructions: string | null; qr: string | null } | null;
}

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePermission('people:manage');
  const q = await apiGet<Detail>(`/quotes/${encodeURIComponent(id)}`);
  if (!q) notFound();
  const owner = session.roles.includes('owner');
  const editable = q.status !== 'approved';
  const st = QUOTE_STATUS[q.status];
  return (
    <div className="stack">
      <PageHead
        title={`${q.label} · ${pkr(q.totalMinor)}`}
        sub={`${q.campus} · ${q.students} student${q.students === 1 ? '' : 's'} × ${pkr(q.perStudentMinor)} · posted by ${q.createdBy} on ${fmtDate(q.createdAt.slice(0, 10))}`}
        actions={
          <Link className="btn secondary" href="/quotes">
            Back
          </Link>
        }
      />
      <p>
        <span className={`status ${st.tone}`}>{st.text}</span>
        {q.status === 'returned' && q.returnedReason && (
          <span className="muted">
            {' '}
            by {q.returnedBy === 'edura' ? 'Edura' : 'the super admin'}: {q.returnedReason}. Edit it
            (add or remove students) to post it again.
          </span>
        )}
        {q.status === 'submitted' && (
          <span className="muted">
            {' '}
            Edura approves it once your payment arrives; the students then become active and join
            their classes automatically. Nothing needs to be filled in again.
          </span>
        )}
      </p>

      {q.payment && (
        <Card title={`Pay for ${q.label}`}>
          <div className="pay-box">
            {q.payment.qr ? (
              // biome-ignore lint/performance/noImgElement: a data URL from Edura's payment settings
              <img src={q.payment.qr} alt="Edura payment QR code" className="pay-qr" />
            ) : (
              <p className="muted">Edura's payment QR code is not available yet.</p>
            )}
            <div className="stack-sm">
              <p>
                Amount: <strong>{pkr(q.totalMinor)}</strong>
              </p>
              <ol className="pay-steps">
                <li>Scan the QR code and pay {pkr(q.totalMinor)}.</li>
                <li>
                  Send a screenshot of the payment with your quote number <strong>{q.label}</strong>
                  {q.payment.contact ? (
                    <>
                      {' '}
                      to{' '}
                      <strong>
                        <Tel n={q.payment.contact} />
                      </strong>{' '}
                      (WhatsApp or SMS)
                    </>
                  ) : null}
                  .
                </li>
                <li>Edura confirms it and your students can sign in.</li>
              </ol>
              {/* Anything extra Edura adds in the portal's payment settings. */}
              {q.payment.instructions && <p className="muted">{q.payment.instructions}</p>}
            </div>
          </div>
        </Card>
      )}

      {owner && (q.status === 'awaiting_owner' || q.status === 'returned') && (
        <OwnerDecision id={q.id} label={q.label} canReturn={q.status === 'awaiting_owner'} />
      )}
      {!owner && q.status === 'awaiting_owner' && (
        <p className="notice">Waiting for your super admin to approve it and send it to Edura.</p>
      )}

      <Card title="Students on this quote">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Class</th>
                <th>Guardian</th>
                {editable && <th aria-label="Actions" />}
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
                        {g.name} {g.email && <small>{g.email}</small>}
                      </span>
                    ))}
                  </td>
                  {editable && (
                    <td className="actions">
                      {q.lines.length > 1 && (
                        <ActionButton
                          label="Remove"
                          tone="danger"
                          method="DELETE"
                          endpoint={`/quotes/${q.id}/students/${l.userId}`}
                          confirm={`Remove ${l.name} from ${q.label}? Their pending account is deleted and the quote goes for approval again.`}
                        />
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {editable && (
        <div className="row">
          <Link className="btn secondary" href={`/store?quote=${q.id}`}>
            Add students
          </Link>
          <DeleteQuote id={q.id} label={q.label} />
        </div>
      )}
    </div>
  );
}
