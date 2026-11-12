import { redirect } from 'next/navigation';
import { PORTAL_PATH, portalGet } from '../../lib/portal';
import { LoginForm } from './login-form';

/** Signed in: go to the quotes. Otherwise: the staff sign-in (password + authenticator code). */
export default async function PortalHome() {
  const me = await portalGet<{ email: string }>('/auth/me');
  if (me) redirect(`/${PORTAL_PATH}/quotes`);
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>Edura internal</h1>
        <p>Staff sign-in: password, a code emailed to you, and your authenticator app.</p>
      </div>
      <LoginForm slug={PORTAL_PATH} />
    </div>
  );
}
