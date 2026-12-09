import Link from 'next/link';
import { redirect } from 'next/navigation';
import { schoolForSignIn } from '../../lib/school-brand';
import { getSession } from '../../lib/session';
import { Icon } from '../icons';
import { SiteShell } from '../site-shell';
import { ROLES } from './roles';
import { SchoolHead } from './school-head';

export const metadata = {
  title: 'Sign in',
  description:
    'Sign in to Edura as a teacher, student, guardian, administrator or organization owner.',
};

export default async function LoginChooser() {
  if (await getSession()) redirect('/dashboard');
  const brand = await schoolForSignIn();
  return (
    <SiteShell>
      <section className="container section narrow">
        <div className="section-head center">
          {brand && <SchoolHead brand={brand} />}
          <h1>Sign in to {brand?.name ?? 'Edura'}</h1>
          <p>Who are you signing in as?</p>
        </div>
        <ul className="doors">
          {ROLES.map((r) => (
            <li key={r.slug}>
              <Link className="door" href={`/login/${r.slug}`}>
                <span className={`stat-icon ${r.hue}`}>
                  <Icon name={r.icon} />
                </span>
                <span>
                  <strong>{r.label}</strong>
                  <small>{r.blurb}</small>
                </span>
                <Icon name="arrow" size={18} />
              </Link>
            </li>
          ))}
        </ul>
        {!brand && (
          <div className="center register-cta">
            <p className="muted">
              <strong>New organization?</strong> Choose a plan, add your organization’s details and
              create your Owner login.
            </p>
            <Link className="btn" href="/signup">
              Register your organization
            </Link>
          </div>
        )}
      </section>
    </SiteShell>
  );
}
