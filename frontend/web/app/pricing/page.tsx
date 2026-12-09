import Link from 'next/link';
import { apiGet } from '../../lib/session';
import { PlanCards, type PlanView } from '../plan-cards';
import { SiteShell } from '../site-shell';

export const metadata = {
  title: 'Pricing',
  description:
    'Edura plans for schools, academies and colleges: pay per student, start with a 14-day free trial, move up when you need more.',
};

export default async function Pricing() {
  const plans = (await apiGet<PlanView[]>('/billing/plans')) ?? [];
  return (
    <SiteShell>
      <section className="container section">
        <div className="section-head center">
          <h1>Simple per-student pricing</h1>
          <p>
            Every plan starts with a 14-day free trial of that plan: pick the one you want and use
            all of it for two weeks. Pay only for active students, and keep all your data when you
            change plan.
          </p>
        </div>
        {plans.length ? (
          <PlanCards
            plans={plans}
            action={(p) => (
              <Link
                className="btn"
                href={`/signup?plan=${p.key}`}
                aria-label={`Claim free trial of ${p.name}`}
              >
                Claim free trial
              </Link>
            )}
          />
        ) : (
          <p className="empty-state card">Prices could not be loaded. Please try again shortly.</p>
        )}
        <p className="muted center">
          Every plan includes sign-in with two-step verification, the dashboard, messages,
          notifications, the calendar, the Rahbar assistant, and the student and guardian portals.
          Teachers and staff accounts are free. Prices are in Pakistani rupees.
        </p>
      </section>
    </SiteShell>
  );
}
