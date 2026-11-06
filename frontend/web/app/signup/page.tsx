import { SiteShell } from '../site-shell';
import { SignupForm } from './signup-form';

export const metadata = { title: 'Sign up' };

export default function SignUp() {
  return (
    <SiteShell>
      <section className="container section narrow">
        <div className="section-head center">
          <h1>Register your organization</h1>
          <p>Create your school’s space and your administrator account. It takes a minute.</p>
        </div>
        <SignupForm />
      </section>
    </SiteShell>
  );
}
