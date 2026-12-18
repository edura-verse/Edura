import Link from 'next/link';
import { redirect } from 'next/navigation';
import { schoolForSignIn } from '../../lib/school-brand';
import { getSession } from '../../lib/session';
import { Arrow, SectionLabel } from '../register-bits';
import { SiteShell } from '../site-shell';
import { ROLES } from './roles';
import { SchoolHead } from './school-head';

export const metadata = {
  title: 'Sign in',
  description:
    'Sign in to Edura as a teacher, student, guardian, administrator or organization owner.',
};

// Figma "edura", frame "Sign in · Register direction": the doors as a class roll.
export default async function LoginChooser() {
  if (await getSession()) redirect('/dashboard');
  const brand = await schoolForSignIn();
  return (
    <SiteShell>
      <div className="rg-wrap rg-signin">
        <section aria-labelledby="signin-title">
          {brand && (
            <div className="rg-brand">
              <SchoolHead brand={brand} />
            </div>
          )}
          <SectionLabel n="§ Sign in">Today’s roll call</SectionLabel>
          <h1 id="signin-title" className="rg-display-l">
            Sign in to {brand?.name ?? 'Edura'}.
          </h1>
          <p className="rg-body-l" style={{ marginTop: 8 }}>
            Who are you signing in as?
          </p>
          <div
            className="rg-roll-head rg-mono rg-faint"
            aria-hidden="true"
            style={{ marginTop: 40 }}
          >
            <span>Roll</span>
            <span>Door</span>
          </div>
          <ol className="rg-roll" style={{ marginTop: 0 }}>
            {ROLES.map((r, i) => (
              <li key={r.slug}>
                <Link href={`/login/${r.slug}`}>
                  <span className="rg-mono rg-red">{String(i + 1).padStart(2, '0')}</span>
                  <span>
                    <strong>{r.label}</strong>
                    <span className="rg-body-s">{r.blurb}</span>
                  </span>
                  <span aria-hidden="true">→</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
        {!brand && (
          <aside>
            <div className="rg-sticky">
              <span className="rg-hand">New organization?</span>
              <p>
                Add your organization’s details, choose a plan and create your Owner login. Fourteen
                days free.
              </p>
              <Link className="rg-btn" href="/signup">
                Register your organization
                <Arrow />
              </Link>
            </div>
          </aside>
        )}
      </div>
    </SiteShell>
  );
}
