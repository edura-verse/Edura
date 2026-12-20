import { apiGet } from '../../lib/session';
import type { PlanView } from '../plan-cards';
import { MarginNote, Stamp } from '../register-bits';
import { SiteShell } from '../site-shell';
import { SignupForm } from './signup-form';

export const metadata = {
  title: 'Register your organization',
  description:
    'Register your school, academy or college on Edura in about two minutes and become its administrator. No card, no installation.',
};

// Figma "edura", frame "Sign up · Register direction": the steps as register columns and the form
// as a printed admission form.
export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  const { plan } = await searchParams;
  const plans = (await apiGet<PlanView[]>('/billing/plans')) ?? [];
  return (
    <SiteShell>
      <section className="rg-wrap rg-signup" aria-labelledby="signup-title">
        <h1 id="signup-title" className="sr-only">
          Register your organization
        </h1>
        <div className="rg-signup-body">
          <SignupForm plans={plans} plan={plan} />
          <aside className="rg-signup-aside" aria-label="What happens next">
            <Stamp>14 days free</Stamp>
            <h2 className="rg-display-m" style={{ fontSize: 28 }}>
              What happens next
            </h2>
            <ol>
              <li>Three quick questions about your size, so we can suggest a plan.</li>
              <li>Pick the plan. Every plan is free for 14 days.</li>
              <li>Create your Owner login and confirm your email with a code.</li>
            </ol>
            <MarginNote>takes about 2 minutes</MarginNote>
          </aside>
        </div>
      </section>
    </SiteShell>
  );
}
