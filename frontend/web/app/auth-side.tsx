import Link from 'next/link';
import { Logo } from './icons';

const FEATURES = [
  'Your courses, assignments and results',
  'Attendance and timetable at a glance',
  'Fee vouchers and receipts, always on hand',
  'A private, secure space for your institution',
];

/** The chalkboard beside the sign-in and confirm-email forms (needs register.css). */
export function AuthSide() {
  return (
    <aside className="rg-auth-side">
      <Link href="/home" className="rg-logo on-dark" aria-label="Edura home">
        <Logo />
      </Link>
      <div>
        <p className="rg-mono">For students, teachers and organizations</p>
        {/* A tagline, not a heading: the page's h1 is the form's title. */}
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
  );
}
