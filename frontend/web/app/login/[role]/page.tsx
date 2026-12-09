import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { schoolForSignIn } from '../../../lib/school-brand';
import { getSession } from '../../../lib/session';
import { Icon, type IconName, Logo } from '../../icons';
import { LoginForm } from '../login-form';
import { findRole } from '../roles';
import { SchoolHead } from '../school-head';

const FEATURES: { icon: IconName; text: string }[] = [
  { icon: 'courses', text: 'Your courses, assignments and results' },
  { icon: 'attendance', text: 'Attendance and timetable at a glance' },
  { icon: 'fees', text: 'Fee vouchers and receipts, always on hand' },
  { icon: 'lock', text: 'A private, secure space for your institution' },
];

export async function generateMetadata({ params }: { params: Promise<{ role: string }> }) {
  const role = findRole((await params).role);
  return {
    title: role ? `${role.label} sign in` : 'Sign in',
    description: role ? `${role.label}: ${role.blurb}. ${role.hint}` : undefined,
  };
}

export default async function RoleLogin({ params }: { params: Promise<{ role: string }> }) {
  const role = findRole((await params).role);
  if (!role) notFound();
  if (await getSession()) redirect('/dashboard');
  const brand = await schoolForSignIn();
  return (
    <div className="auth">
      <aside className="auth-side">
        <Link href="/home" aria-label="Edura home">
          <Logo />
        </Link>
        <div className="auth-pitch">
          <p className="eyebrow">For students, teachers and organizations</p>
          {/* A tagline, not a heading: the page's h1 is the sign-in form's title. */}
          <p className="auth-title">
            Everything for your <mark>learning</mark>, in one place.
          </p>
          <ul>
            {FEATURES.map((f) => (
              <li key={f.text}>
                <span className="feature-icon">
                  <Icon name={f.icon} size={18} />
                </span>
                {f.text}
              </li>
            ))}
          </ul>
        </div>
        <p className="auth-foot">Made for schools, academies and colleges in Pakistan.</p>
      </aside>
      <main className="auth-main">
        <div className="auth-form">
          <div className="auth-head">
            <Link className="back" href="/login">
              ← All sign-in options
            </Link>
            {brand && <SchoolHead brand={brand} />}
            <h1>
              {role.label} sign in{brand ? ` to ${brand.name}` : ''}
            </h1>
            <p>{role.hint}</p>
          </div>
          <LoginForm
            door={role.slug}
            school={brand ? { code: brand.code, name: brand.name } : undefined}
          />
          {role.slug === 'owner' && !brand && (
            <p className="muted">
              New organization? <Link href="/signup">Register it here</Link>: choose a plan, then
              add your details.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
