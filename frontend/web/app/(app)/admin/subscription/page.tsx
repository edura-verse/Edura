import { fmtDate, pkr } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { Card, PageHead, Pill, Stat } from '../../ui';

export const metadata = { title: 'Subscription' };

interface B {
  plan: { key: string; name: string; features: string[] };
  status: string;
  trialEndsOn: string | null;
  renewsOn: string | null;
  requestedPlan: string | null;
  pricing: {
    enrollmentFeeMinor: number;
    monthlyFeeMinor: number;
    monthlyMinMinor: number;
    monthlyMaxMinor: number;
    effectiveFrom: string;
    firstMonthPerNewStudentMinor: number;
  } | null;
  usage: { activeStudents: number; pendingStudents: number; estimatedMonthlyMinor: number | null };
  availablePlans: { key: string; name: string; features: string[] }[];
  events: { event: string; at: string }[];
}

export default async function Subscription() {
  const s = await requirePermission('settings:read');
  const b = await apiGet<B>('/billing');
  if (!b) return <p className="empty-state card">Unavailable.</p>;
  return (
    <div className="stack">
      <PageHead
        title="Subscription"
        sub="Your plan, the per-student price and what it includes. Online payment is not connected yet: the Edura team confirms payments and plan changes with you directly."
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
      {b.pricing && (
        <Card title="Per-student pricing">
          <p>
            New student: <strong>{pkr(b.pricing.enrollmentFeeMinor)}</strong> one-time enrolment +{' '}
            <strong>{pkr(b.pricing.monthlyFeeMinor)}</strong> first month ={' '}
            <strong>{pkr(b.pricing.firstMonthPerNewStudentMinor)}</strong>. From the second month:{' '}
            <strong>{pkr(b.pricing.monthlyFeeMinor)}</strong> per student per month (can range{' '}
            {pkr(b.pricing.monthlyMinMinor)} to {pkr(b.pricing.monthlyMaxMinor)}).
          </p>
          {b.usage.estimatedMonthlyMinor !== null && (
            <p>
              Estimated monthly charge for your {b.usage.activeStudents} active students:{' '}
              <strong>{pkr(b.usage.estimatedMonthlyMinor)}</strong>.
            </p>
          )}
          <p className="muted">
            Prices are set by Edura (effective {fmtDate(b.pricing.effectiveFrom)}) and are not final
            billing: invoicing is not connected yet.
          </p>
        </Card>
      )}
      <Card title="Plans">
        <ul className="todo">
          {b.availablePlans.map((p) => (
            <li key={p.key}>
              <span>
                <strong>{p.name}</strong> {p.key === b.plan.key && <Pill tone="ok">Current</Pill>}{' '}
                {p.key === b.requestedPlan && <Pill tone="warn">Change requested</Pill>} —{' '}
                {p.features.length
                  ? `includes ${p.features.map((f) => f.replace('_', ' ')).join(', ')}`
                  : 'core features'}{' '}
                {p.key !== b.plan.key && p.key !== b.requestedPlan && can(s, 'settings:manage') && (
                  <ActionButton
                    label="Request this plan"
                    endpoint="/billing/change-request"
                    body={{ planKey: p.key }}
                    confirm={`Request a change to ${p.name}? Nothing changes until Edura confirms it.`}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {b.events.length > 0 && (
        <Card title="History">
          <ul className="todo">
            {b.events.map((e) => (
              <li key={e.at}>
                <span>
                  {new Date(e.at).toLocaleDateString('en-GB')} · {e.event.replace(/_/g, ' ')}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
