import { redirect } from 'next/navigation';
import { getSession } from '../../lib/session';
import { Icon, type IconName, Logo } from '../icons';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in' };

const FEATURES: { icon: IconName; text: string }[] = [
  { icon: 'courses', text: 'Your courses, assignments and results' },
  { icon: 'attendance', text: 'Attendance and timetable at a glance' },
  { icon: 'fees', text: 'Fee vouchers and receipts, always on hand' },
  { icon: 'lock', text: 'A private, secure space for your institution' },
];

export default async function LoginPage() {
  if (await getSession()) redirect('/');
  return (
    <div className="auth">
      <aside className="auth-side">
        <Logo />
        <div className="auth-pitch">
          <p className="eyebrow">For students, teachers and schools</p>
          <h2>
            Everything for your <mark>learning</mark>, in one place.
          </h2>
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
        <p className="auth-foot">Made for schools, colleges and academies in Pakistan.</p>
      </aside>
      <main className="auth-main">
        <div className="auth-form">
          <div className="auth-head">
            <h1>Welcome back</h1>
            <p>Sign in with the account your institution created for you.</p>
          </div>
          <LoginForm />
        </div>
      </main>
    </div>
  );
}
