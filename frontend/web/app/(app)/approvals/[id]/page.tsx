import Link from 'next/link';
import { forbidden, notFound } from 'next/navigation';
import { fmtDateTime, pkr } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { PageHead, Pill } from '../../ui';
import { ACTION_WORD, permLabel, STATUS_TONE, STATUS_WORD } from '../labels';
import { DecideBox } from './decide';

export const metadata = { title: 'Approval' };

interface Detail {
  id: string;
  kindTitle: string;
  summary: string;
  amountMinor: number | null;
  status: string;
  requester: string;
  requestedBy: string;
  createdAt: string;
  decidedAt: string | null;
  steps: {
    index: number;
    permission: string;
    minAmountMinor: number | null;
    state: 'approved' | 'current' | 'rejected' | 'waiting';
    approvedBy: string | null;
  }[];
  timeline: {
    id: string;
    action: string;
    step: number;
    actor: string | null;
    onBehalfOf: string | null;
    note: string | null;
    at: string;
  }[];
  details: { label: string; value: string }[];
  link: string | null;
  canDecide: boolean;
  cannotDecide: string | null;
  canCancel: boolean;
}

const STEP_WORD = {
  approved: 'Approved',
  current: 'Waiting',
  rejected: 'Rejected',
  waiting: 'Not yet',
};

export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (s.roles.some((r) => r === 'student' || r === 'guardian')) forbidden();
  const { id } = await params;
  const d = await apiGet<Detail>(`/approvals/${encodeURIComponent(id)}`);
  if (!d) notFound();
  return (
    <div className="stack">
      <PageHead
        title={d.summary}
        sub={`${d.kindTitle} · asked by ${d.requester} on ${fmtDateTime(d.createdAt)}`}
        actions={
          <Link className="btn secondary" href="/approvals">
            Back to Approvals
          </Link>
        }
      />
      <section className="card card-body stack">
        <p>
          <Pill tone={STATUS_TONE[d.status]}>{STATUS_WORD[d.status] ?? d.status}</Pill>
          {d.amountMinor !== null && <strong className="approval-gap">{pkr(d.amountMinor)}</strong>}
          {d.decidedAt && (
            <span className="hint approval-gap">Decided {fmtDateTime(d.decidedAt)}</span>
          )}
        </p>
        {d.details.length > 0 && (
          <dl className="approval-facts">
            {d.details.map((x) => (
              <div key={x.label}>
                <dt>{x.label}</dt>
                <dd>{x.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {d.link && <Link href={d.link}>Open the item itself</Link>}
      </section>
      <section className="card card-body">
        <h2>Who has to approve</h2>
        <ol className="approval-steps">
          {d.steps.map((st) => (
            <li key={st.index}>
              <strong>{permLabel(st.permission)}</strong>{' '}
              <Pill
                tone={
                  st.state === 'approved'
                    ? 'ok'
                    : st.state === 'rejected'
                      ? 'danger'
                      : st.state === 'current'
                        ? 'warn'
                        : undefined
                }
              >
                {STEP_WORD[st.state]}
              </Pill>
              {st.approvedBy && <span className="hint"> by {st.approvedBy}</span>}
              {st.minAmountMinor !== null && (
                <small className="hint"> (needed from {pkr(st.minAmountMinor)})</small>
              )}
            </li>
          ))}
        </ol>
      </section>
      <DecideBox
        id={d.id}
        canDecide={d.canDecide}
        canCancel={d.canCancel}
        isOwn={d.requestedBy === s.userId}
        cannotDecide={d.cannotDecide}
      />
      <section className="card card-body">
        <h2>Timeline</h2>
        <ul className="approval-timeline">
          {d.timeline.map((t) => (
            <li key={t.id}>
              <strong>{t.actor ?? 'Edura'}</strong>
              {t.onBehalfOf ? ` (for ${t.onBehalfOf})` : ''} {ACTION_WORD[t.action] ?? t.action}
              <small className="hint"> · {fmtDateTime(t.at)}</small>
              {t.note && <p className="approval-note">{t.note}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
