import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { PlanCards, type PlanView } from '../../../plan-cards';
import { ActionButton, DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { Card, PageHead, Pill, Stat } from '../../ui';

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
  request: { plan: string; headcount: { students: number; teachers: number } | null } | null;
  availablePlans: PlanView[];
  events: {
    event: string;
    at: string;
    detail: { from?: string; to?: string; reason?: string } | null;
  }[];
}

const limit = (n: number | null) => (n === null ? 'unlimited' : n);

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
              ` for ${b.request.headcount.students} students and ${b.request.headcount.teachers} teachers`}
            . You stay on {b.plan.name} until Edura confirms your payment.
          </p>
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
          ) : (
            <ModalButton
              label={rank(p.key) > rank(b.plan.key) ? `Ask for ${p.name}` : `Switch to ${p.name}`}
              title={`${p.name}: how many people?`}
              className="btn small secondary"
              icon={null}
            >
              <p className="muted">
                {rank(p.key) > rank(b.plan.key)
                  ? `Edura moves you to ${p.name} once your payment is confirmed. Until then you stay on ${b.plan.name}.`
                  : `Features ${p.name} does not include are locked straight away (their data is kept).`}{' '}
                {pkr(p.monthlyMinor)} per student applies from your next bill.
              </p>
              <DataForm
                endpoint="/billing/plan"
                extra={{ planKey: p.key }}
                submit={rank(p.key) > rank(b.plan.key) ? 'Send request' : `Switch to ${p.name}`}
                done={rank(p.key) > rank(b.plan.key) ? 'Request sent to Edura.' : 'Plan changed.'}
                fields={[
                  {
                    name: 'students',
                    label: 'Number of students',
                    type: 'number',
                    required: true,
                    min: 0,
                    max: p.maxStudents ?? undefined,
                    defaultValue: b.usage.students,
                    hint: `${p.name} allows ${limit(p.maxStudents)}.`,
                  },
                  {
                    name: 'teachers',
                    label: 'Number of teachers',
                    type: 'number',
                    required: true,
                    min: 0,
                    max: p.maxTeachers ?? undefined,
                    defaultValue: b.usage.teachers,
                    hint: `${p.name} allows ${limit(p.maxTeachers)}.`,
                  },
                ]}
              />
            </ModalButton>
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
