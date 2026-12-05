import { requireSession } from '../../../lib/session';
import { AppLock } from './app-lock';
import { MfaSetup } from './mfa-setup';

export const metadata = { title: 'Security' };

export default async function SecurityPage() {
  const session = await requireSession({ allowWithoutMfa: true });
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Security</h1>
        <p>Protect your account with a one-time code from an authenticator app.</p>
      </div>
      <MfaSetup enabled={session.mfaVerified} />
      <AppLock />
    </div>
  );
}
