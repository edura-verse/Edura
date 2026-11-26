import { apiGet } from '../../lib/session';
import type { PlanView } from '../plan-cards';
import { SiteShell } from '../site-shell';
import { SignupForm } from './signup-form';

export const metadata = {
  title: 'Register your school',
  description:
    'Register your school, college or academy on Edura in about two minutes and become its administrator. No card, no installation.',
};

export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  const { plan = 'basic' } = await searchParams;
  const plans = (await apiGet<PlanView[]>('/billing/plans')) ?? [];
  return (
    <SiteShell>
      <section className="container section narrow">
        <div className="section-head center">
          <h1>Register your organization</h1>
          <p>Create your school’s space and your Owner account. It takes a minute.</p>
        </div>
        <SignupForm plans={plans} plan={plan} />
      </section>
    </SiteShell>
  );
}
