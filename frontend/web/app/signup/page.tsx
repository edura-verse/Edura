import { apiGet } from '../../lib/session';
import type { PlanView } from '../plan-cards';
import { SiteShell } from '../site-shell';
import { SignupForm } from './signup-form';

export const metadata = {
  title: 'Register your organization',
  description:
    'Register your school, academy or college on Edura in about two minutes and become its administrator. No card, no installation.',
};

export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  const { plan } = await searchParams;
  const plans = (await apiGet<PlanView[]>('/billing/plans')) ?? [];
  return (
    <SiteShell>
      <section className="container section">
        <div className="section-head center">
          <h1>Register your organization</h1>
          <p>
            Tell us about your organization, choose a plan (we recommend one), then create your
            Owner login.
          </p>
        </div>
        <SignupForm plans={plans} plan={plan} />
      </section>
    </SiteShell>
  );
}
