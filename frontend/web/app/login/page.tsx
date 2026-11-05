import { redirect } from 'next/navigation';
import { getSession } from '../../lib/session';
import { LoginForm } from './login-form';

export default async function LoginPage() {
  if (await getSession()) redirect('/');
  return (
    <div className="auth">
      <aside className="auth-side">
        <span className="wordmark">Edura</span>
        <div>
          <h2>School management, in one place.</h2>
          <ul>
            <li>Attendance, courses, assignments and results</li>
            <li>Fee vouchers and records for every student</li>
            <li>Separate, private workspace for each institution</li>
          </ul>
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-form">
          <h1>Sign in</h1>
          <p>Use the account your institution created for you.</p>
          <LoginForm />
        </div>
      </main>
    </div>
  );
}
