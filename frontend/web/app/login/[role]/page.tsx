import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { schoolForSignIn } from '../../../lib/school-brand';
import { mainHost } from '../../../lib/school-host';
import { getSession } from '../../../lib/session';
import { Logo } from '../../icons';
import { MarginNote } from '../../register-bits';
import { rgFonts } from '../../register-fonts';
import { LoginForm } from '../login-form';
import { findRole } from '../roles';
import { SchoolHead } from '../school-head';
import '../../register.css';

const FEATURES = [
  'Your courses, assignments and results',
  'Attendance and timetable at a glance',
  'Fee vouchers and receipts, always on hand',
  'A private, secure space for your institution',
];

export async function generateMetadata({ params }: { params: Promise<{ role: string }> }) {
  const role = findRole((await params).role);
  return {
    title: role ? `${role.label} sign in` : 'Sign in',
    description: role ? `${role.label}: ${role.blurb}. ${role.hint}` : undefined,
  };
}

// Figma "edura", frame "Sign in · Teacher · Register direction": a chalkboard beside the form.
export default async function RoleLogin({ params }: { params: Promise<{ role: string }> }) {
  const role = findRole((await params).role);
  if (!role) notFound();
  if (await getSession()) redirect('/dashboard');
  const brand = await schoolForSignIn();
  return (
    <div className={`rg ${rgFonts} rg-auth`}>
      <aside className="rg-auth-side">
        <Link href="/home" className="rg-logo on-dark" aria-label="Edura home">
          <Logo />
        </Link>
        <div>
          <p className="rg-mono">For students, teachers and organizations</p>
          {/* A tagline, not a heading: the page's h1 is the sign-in form's title. */}
          <p className="rg-display-l">
            Everything for your <em>learning</em>, in one place.
          </p>
          <ul>
            {FEATURES.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
        <p>Made for schools, academies and colleges in Pakistan.</p>
      </aside>
      <main className="rg-auth-main">
        <div className="rg-auth-form">
          <Link className="rg-back" href="/login">
            ← All sign-in options
          </Link>
          {brand && <SchoolHead brand={brand} />}
          <h1 className="rg-display-l">
            {role.label} sign in{brand ? ` to ${brand.name}` : ''}.
          </h1>
          <p className="rg-body-m">{role.hint}</p>
          <LoginForm
            door={role.slug}
            school={brand ? { code: brand.code, name: brand.name } : undefined}
            main={brand ? mainHost((await headers()).get('host')) : null}
          />
          <MarginNote>first time? you’ll choose your own password</MarginNote>
          {role.slug === 'owner' && !brand && (
            <p className="rg-body-s">
              New organization?{' '}
              <Link className="rg-link" href="/signup">
                Register it here
              </Link>
              : add your details, then choose a plan.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
