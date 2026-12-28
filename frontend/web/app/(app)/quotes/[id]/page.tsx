import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { canPay, NoPayment, PayDetails, type Payment } from '../../pay-box';
import { Card, PageHead } from '../../ui';
import { QUOTE_STATUS, type Quote } from '../quote-types';
import { DeleteQuote, OwnerDecision, ProofUpload, TakeFree } from './quote-controls';

export const metadata = { title: 'Quote' };

interface Detail extends Quote {
  lines: {
    userId: string;
    name: string;
    username: string | null;
    /** 'active' on a quote made after the trial: they are in school already. */
    status: string;
    className: string | null;
    rollNo: string | null;
    guardians: { name: string; email: string | null }[];
  }[];
  /** Only for the super admin, once the quote is with Edura. */
  payment: Payment | null;
  proofAt: string | null;
  /** The free trial still has places for every student on this quote. */
  trialFree: boolean;
}

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePermission('people:manage');
  const q = await apiGet<Detail>(`/quotes/${encodeURIComponent(id)}`);
  if (!q) notFound();
  const owner = session.roles.includes('owner');
  const upgrade = q.kind === 'plan_upgrade';
  const editable = q.status !== 'approved' && !upgrade;
  const st = QUOTE_STATUS[q.status];
  // A quote for students enrolled free during the trial: they sign in already, nothing waits on it.
  const enrolled = !upgrade && q.lines.length > 0 && q.lines.every((l) => l.status === 'active');
  return (
    <div className="stack">
      <PageHead
        title={
          upgrade
            ? `${q.label} · about ${pkr(q.totalMinor)} a month`
            : `${q.label} · ${pkr(q.totalMinor)}`
        }
        sub={
          upgrade
            ? `Plan upgrade: ${q.plan?.from ?? ''} → ${q.plan?.to ?? ''} · asked by ${q.createdBy} on ${fmtDate(q.createdAt.slice(0, 10))}`
            : `${q.campus} · ${q.students} student${q.students === 1 ? '' : 's'} × ${pkr(q.perStudentMinor)} · posted by ${q.createdBy} on ${fmtDate(q.createdAt.slice(0, 10))}`
        }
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
            by {q.returnedBy === 'edura' ? 'Edura' : 'the super admin'}: {q.returnedReason}.{' '}
            {upgrade
              ? 'Ask for the plan again on the Your plan page if you still want it.'
              : 'Edit it (add or remove students) to post it again.'}
          </span>
        )}
        {q.status === 'submitted' && (
          <span className="muted">
            {' '}
            {upgrade
              ? `Edura approves it once your payment arrives; you then move to ${q.plan?.to ?? 'the new plan'} straight away. Until then you stay on ${q.plan?.from ?? 'your current plan'}.`
              : enrolled
                ? 'These students were enrolled free during your trial and keep signing in. Edura approves the quote once your payment arrives.'
                : 'Edura approves it once your payment arrives; the students then become active and join their classes automatically. Nothing needs to be filled in again.'}
          </span>
        )}
      </p>

      {q.payment && (
        <Card title={`Pay for ${q.label}`}>
          <p>
            {upgrade ? 'About' : 'Amount:'} <strong>{pkr(q.totalMinor)}</strong>
            {upgrade &&
              ' a month on the new plan; Edura confirms the exact amount when it receives your proof.'}
          </p>
          {canPay(q.payment) ? (
            <div className="pay-box">
              <PayDetails payment={q.payment} />
              <div className="stack-sm">
                <ol className="pay-steps">
                  <li>
                    Pay{upgrade ? '' : ` ${pkr(q.totalMinor)}`} to Edura using the details here,
                    with your quote number <strong>{q.label}</strong>.
                  </li>
                  <li>
                    {owner
                      ? 'Upload a screenshot or PDF of the payment below.'
                      : 'Send Edura a screenshot of the payment.'}
                  </li>
                  <li>
                    {upgrade
                      ? `Edura confirms it and moves you to ${q.plan?.to ?? 'the new plan'}.`
                      : enrolled
                        ? 'Edura confirms it and these students are paid for.'
                        : 'Edura confirms it and your students can sign in.'}
                  </li>
                </ol>
                {owner && (
                  <ProofUpload
                    id={q.id}
                    uploadedOn={q.proofAt ? fmtDate(q.proofAt.slice(0, 10)) : null}
                  />
                )}
              </div>
            </div>
          ) : (
            <NoPayment
              payment={q.payment}
              keeps={upgrade ? 'your request stays open' : 'your students stay on the quote'}
              message={`Assalam o Alaikum Edura support. How do we pay for quote ${q.label} (${pkr(q.totalMinor)})?`}
            />
          )}
        </Card>
      )}

      {owner && q.trialFree && <TakeFree id={q.id} />}

      {owner && !upgrade && (q.status === 'awaiting_owner' || q.status === 'returned') && (
        <OwnerDecision id={q.id} label={q.label} canReturn={q.status === 'awaiting_owner'} />
      )}
      {!owner && q.status === 'awaiting_owner' && (
        <p className="notice">Waiting for your super admin to approve it and send it to Edura.</p>
      )}

      {upgrade && (
        <Card title="About this upgrade">
          <p>
            {q.plan?.headcount
              ? `You told Edura about ${q.plan.headcount.students} students and ${q.plan.headcount.teachers} teachers. `
              : ''}
            The plan is changed on <Link href="/admin/subscription">Admin → Your plan</Link>, where
            you can also withdraw the request while it waits.
          </p>
        </Card>
      )}

      {!upgrade && (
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
                      <Link href={`/students/${l.userId}`}>{l.name}</Link>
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
                            confirm={
                              l.status === 'active'
                                ? `Remove ${l.name} from ${q.label}? They stay enrolled and can still sign in; you are asked to pay for them again.`
                                : `Remove ${l.name} from ${q.label}? Their pending account is deleted and the quote goes for approval again.`
                            }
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
      )}

      {editable && (
        <div className="row">
          <Link className="btn secondary" href={`/store?quote=${q.id}`}>
            Add students
          </Link>
          <DeleteQuote
            id={q.id}
            label={q.label}
            enrolled={q.lines.some((l) => l.status === 'active')}
          />
        </div>
      )}
    </div>
  );
}
