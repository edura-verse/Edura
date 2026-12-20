import Link from 'next/link';
import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { PlanCards, type PlanView } from '../../../plan-cards';
import { ActionButton } from '../../kit';
import { Card, PageHead, Pill, Stat, Tel } from '../../ui';

export const metadata = { title: 'Your plan' };

interface B {
  plan: PlanView;
  status: string;
  trialEndsOn: string | null;
  renewsOn: string | null;
  usage: {
    activeStudents: number;
    pendingStudents: number;
    activeCampuses: number;
    /** As the plan limits count them: students incl. pending payment, active teachers. */
    students: number;
    teachers: number;
    /** Active institutes in the organization (one subscription covers them all). */
    institutes: number;
    estimatedMonthlyMinor: number;
  };
  /** An upgrade waiting for Edura's approval. */
  request: {
    plan: string;
    headcount: { students: number; teachers: number } | null;
    estimatedMonthlyMinor: number;
    /** The request's code (Q-number) in People → Quotes. */
    quote: { id: string; label: string } | null;
  } | null;
  /** How to pay Edura for the waiting upgrade; only for those who manage billing. */
  payment: { contact: string | null; instructions: string | null; qr: string | null } | null;
  availablePlans: PlanView[];
  events: {
    event: string;
    at: string;
    detail: { from?: string; to?: string; reason?: string } | null;
  }[];
}

const limit = (n: number | null) => (n === null ? 'unlimited' : n);
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default async function Subscription() {
  const s = await requirePermission('settings:read');
  const b = await apiGet<B>('/billing');
  if (!b) return <p className="empty-state card">Unavailable.</p>;
  const rank = (key: string) => b.availablePlans.findIndex((p) => p.key === key);
  const name = (key?: string) => b.availablePlans.find((p) => p.key === key)?.name ?? key;
  return (
    <div className="stack">
      <PageHead
        title="Your plan"
        sub="Moving to a bigger plan is a request: Edura moves you once your payment is confirmed. Moving to a smaller plan happens straight away. The new per-student price applies from your next bill on the 1st, and your data is always kept."
      />
      <dl className="stats">
        <Stat label="Plan" value={b.plan.name} icon="shield" hue="blue" />
        <Stat
          label="Status"
          value={<Pill tone={b.status === 'active' ? 'ok' : 'warn'}>{b.status}</Pill>}
          icon="check"
          hue="green"
        />
        <Stat
          label={b.status === 'trial' ? 'Trial ends' : 'Renews'}
          value={fmtDate(b.trialEndsOn ?? b.renewsOn)}
          icon="calendar"
          hue="yellow"
        />
        <Stat label="Active students" value={b.usage.activeStudents} icon="students" hue="teal" />
      </dl>
      <p className="muted">
        Estimated monthly charge for your active students on {b.plan.name}
        {b.usage.institutes > 1
          ? `, across all ${b.usage.institutes} institutes of your organization`
          : ''}
        : <strong>{pkr(b.usage.estimatedMonthlyMinor)}</strong>. You have {b.usage.activeCampuses}{' '}
        active campus{b.usage.activeCampuses === 1 ? '' : 'es'}, {b.usage.students} of{' '}
        {limit(b.plan.maxStudents)} students (pending payment included) and {b.usage.teachers} of{' '}
        {limit(b.plan.maxTeachers)} teachers.
      </p>
      {b.request && (
        <Card title="Waiting for Edura">
          <p>
            You asked to move to <strong>{name(b.request.plan)}</strong>
            {b.request.headcount &&
              ` for ${count(b.request.headcount.students, 'student')} and ${count(b.request.headcount.teachers, 'teacher')}`}
            . You stay on {b.plan.name} until Edura confirms your payment.
          </p>
          {b.request.quote && (
            <p>
              Your code for this upgrade is{' '}
              {b.payment ? (
                <Link href={`/quotes/${b.request.quote.id}`}>
                  <strong>{b.request.quote.label}</strong>
                </Link>
              ) : (
                <strong>{b.request.quote.label}</strong>
              )}
              . Quote it when you pay: it is also listed in People → Quotes.
            </p>
          )}
          {b.payment && (
            <div className="pay-box">
              {b.payment.qr ? (
                // biome-ignore lint/performance/noImgElement: a data URL from Edura's payment settings
                <img src={b.payment.qr} alt="Edura payment QR code" className="pay-qr" />
              ) : (
                <p className="muted">Edura's payment QR code is not available yet.</p>
              )}
              <div className="stack-sm">
                <p>
                  <strong>How to pay</strong>
                </p>
                <ol className="pay-steps">
                  <li>
                    {b.payment.qr
                      ? 'Scan the QR code and pay.'
                      : 'Pay Edura as the details below say, or ask Edura how to pay.'}{' '}
                    On {name(b.request.plan)} your students come to about{' '}
                    <strong>{pkr(b.request.estimatedMonthlyMinor)}</strong> a month; Edura confirms
                    the exact amount when it receives your proof.
                  </li>
                  <li>
                    Send a screenshot of the payment with your code{' '}
                    <strong>{b.request.quote?.label ?? name(b.request.plan)}</strong>
                    {b.payment.contact ? (
                      <>
                        {' '}
                        to{' '}
                        <strong>
                          <Tel n={b.payment.contact} />
                        </strong>{' '}
                        (WhatsApp or SMS)
                      </>
                    ) : null}
                    .
                  </li>
                  <li>Edura confirms it and moves you to {name(b.request.plan)}.</li>
                </ol>
                {b.payment.instructions && <p className="muted">{b.payment.instructions}</p>}
              </div>
            </div>
          )}
          {can(s, 'billing:manage') && (
            <ActionButton
              label="Withdraw request"
              endpoint="/billing/plan/request"
              method="DELETE"
              confirm="Withdraw your request for a bigger plan?"
            />
          )}
        </Card>
      )}
      <PlanCards
        plans={b.availablePlans}
        current={b.plan.key}
        action={(p) =>
          p.key === b.plan.key ? (
            <Pill tone="ok">Current plan</Pill>
          ) : p.key === b.request?.plan ? (
            <Pill tone="warn">Waiting for Edura</Pill>
          ) : !can(s, 'billing:manage') ? null : !p.features.includes('organizations') &&
            b.usage.institutes > 1 ? (
            <p className="muted">
              Your organization has {b.usage.institutes} institutes; only Enterprise allows more
              than one.
            </p>
          ) : p.maxCampuses !== null && b.usage.activeCampuses > p.maxCampuses ? (
            <p className="muted">
              Archive campuses down to {p.maxCampuses} under Admin, Campuses to switch to this plan.
            </p>
          ) : (p.maxStudents !== null && b.usage.students > p.maxStudents) ||
            (p.maxTeachers !== null && b.usage.teachers > p.maxTeachers) ? (
            <p className="muted">
              You have {b.usage.students} students and {b.usage.teachers} teachers; {p.name} allows{' '}
              {limit(p.maxStudents)} and {limit(p.maxTeachers)}.
            </p>
          ) : (
            // No form: Edura counts your students and teachers itself and sends the request.
            <ActionButton
              label={rank(p.key) > rank(b.plan.key) ? `Ask for ${p.name}` : `Switch to ${p.name}`}
              endpoint="/billing/plan"
              body={{ planKey: p.key }}
              confirm={`${
                rank(p.key) > rank(b.plan.key)
                  ? `Ask Edura to move you to ${p.name} for ${b.usage.students} students and ${b.usage.teachers} teachers? Edura moves you once your payment is confirmed; until then you stay on ${b.plan.name}.`
                  : `Switch to ${p.name} now? Features it does not include are locked straight away (their data is kept).`
              } ${pkr(p.monthlyMinor)} per student applies from your next bill.`}
            />
          )
        }
      />
      {b.events.length > 0 && (
        <Card title="History">
          <ul className="todo">
            {b.events.map((e) => (
              <li key={e.at}>
                <span>
                  {new Date(e.at).toLocaleDateString('en-GB')} ·{' '}
                  {e.event === 'plan_changed' && e.detail
                    ? `Plan changed from ${name(e.detail.from)} to ${name(e.detail.to)}`
                    : e.event === 'plan_requested'
                      ? `Asked Edura for ${name(e.detail?.to)}`
                      : e.event === 'plan_request_declined'
                        ? `Edura declined ${name(e.detail?.to)}: ${e.detail?.reason ?? ''}`
                        : e.event === 'plan_request_cancelled'
                          ? 'Plan request withdrawn'
                          : e.event.replace(/_/g, ' ')}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
