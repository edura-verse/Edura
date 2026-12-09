import { redirect } from 'next/navigation';
import { requireSession } from '../../lib/session';
import { Logo } from '../icons';
import { LogoutButton } from '../logout-button';
import { ChangePasswordForm } from './change-password-form';

export const metadata = { title: 'Choose a new password' };

export default async function ChangePasswordPage() {
  const session = await requireSession({ allowPasswordChange: true, allowWithoutMfa: true });
  if (!session.mustChangePassword) redirect('/dashboard');
  return (
    <div className="auth-main solo">
      <div className="auth-form">
        <Logo />
        <div className="auth-head">
          <h1>Choose a new password</h1>
          <p>
            You are using a temporary password from your organization. Set your own to continue.
          </p>
        </div>
        <ChangePasswordForm />
        <LogoutButton />
      </div>
    </div>
  );
}
