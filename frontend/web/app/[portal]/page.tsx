import { redirect } from 'next/navigation';
import { PORTAL_PATH, portalGet } from '../../lib/portal';
import { Logo } from '../icons';
import { rgFonts } from '../register-fonts';
import { LoginForm } from './login-form';
import '../register.css';

const CHECKS = ['Your password', 'A code emailed to you', 'A code from your authenticator app'];

/**
 * Signed in: go to the quotes. Otherwise the staff sign-in, on a screen of its own with nothing of
 * the console around it (Figma "edura", T40–T42 "Staff sign-in").
 */
export default async function PortalHome() {
  const me = await portalGet<{ email: string }>('/auth/me');
  if (me) redirect(`/${PORTAL_PATH}/quotes`);
  return (
    <div className={`rg ${rgFonts} rg-auth`}>
      <aside className="rg-auth-side ops">
        <span className="rg-logo on-dark">
          <Logo />
        </span>
        <div>
          <p className="rg-mono">Edura head office</p>
          {/* A tagline, not a heading: the page's h1 is the form's title. */}
          <p className="rg-display-l">
            Three checks, then <em>you’re in</em>.
          </p>
          <ul>
            {CHECKS.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
        <p>For Edura staff only.</p>
      </aside>
      <main className="rg-auth-main">
        <div className="rg-auth-form">
          <LoginForm slug={PORTAL_PATH} />
        </div>
      </main>
    </div>
  );
}
