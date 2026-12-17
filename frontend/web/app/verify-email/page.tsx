import { redirect } from 'next/navigation';
import { requireSession } from '../../lib/session';
import { Logo } from '../icons';
import { LogoutButton } from '../logout-button';
import { VerifyEmailForm } from './verify-email-form';

export const metadata = { title: 'Confirm your email' };

/** Students and parents who sign in with a username confirm an email (spec 2026-12-15 §2.3). */
export default async function VerifyEmailPage() {
  const session = await requireSession({ allowEmailVerification: true, allowWithoutMfa: true });
  if (!session.mustVerifyEmail) redirect('/dashboard');
  return (
    <div className="auth-main solo">
      <div className="auth-form">
        <Logo />
        <div className="auth-head">
          <h1>Confirm your email</h1>
          <p>
            Add an email address you can open. We send a 6-digit code to it. A family can use one
            address for a parent and every child.
          </p>
        </div>
        <VerifyEmailForm />
        <LogoutButton />
      </div>
    </div>
  );
}
