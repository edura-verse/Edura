'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { pkr } from '../../lib/format';
import { PasswordInput } from '../password-input';

// Clients branch on the stable error `code`, never on message text (docs/api-errors.md).
const MESSAGES: Record<string, string> = {
  SIGNUP_UNAVAILABLE:
    'That email or school code cannot be used. Try another school code, or sign in if you already have an Edura account.',
  PLAN_STUDENT_LIMIT: 'That plan has room for fewer students. Choose a bigger plan.',
  PLAN_TEACHER_LIMIT: 'That plan has room for fewer teachers. Choose a bigger plan.',
  RATE_LIMITED: 'Too many attempts. Please wait a while and try again.',
  ORIGIN_NOT_ALLOWED: 'This page is not allowed to sign up. Reload and try again.',
};

// Which field failed validation (path from the API) -> a plain-language message.
const FIELD_MESSAGES: Record<string, string> = {
  organizationName: 'Please enter your organization’s name.',
  schoolCode:
    'The school code must be 3 to 40 letters, numbers or hyphens, and cannot be a reserved word.',
  adminName: 'Please enter your name.',
  email: 'Please enter a valid email address.',
  password: 'Your password must be at least 10 characters and different from your email.',
  students: 'Please enter how many students you have (0 or more).',
  teachers: 'Please enter how many teachers you have (0 or more).',
};

const TYPES = [
  ['school', 'School'],
  ['college', 'College'],
  ['academy', 'Academy'],
  ['tuition_center', 'Tuition center'],
  ['institute', 'Institute'],
  ['other', 'Other'],
] as const;

/** "Beaconhouse Lahore" -> "beaconhouse-lahore" (matches the backend's school code rules). */
const suggestCode = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

export function SignupForm({
  plans,
  plan,
}: {
  plans: {
    key: string;
    name: string;
    monthlyMinor: number;
    maxStudents: number | null;
    maxTeachers: number | null;
  }[];
  plan: string;
}) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '');
    try {
      const res = await fetch('/api/signup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          organizationName: text('organizationName'),
          type: text('type'),
          schoolCode: code,
          adminName: text('adminName'),
          email: text('email'),
          password: text('password'),
          planKey: text('planKey') || undefined,
          students: Number(text('students')),
          teachers: Number(text('teachers')),
        }),
      });
      if (res.ok) {
        // New administrators must turn on two-step verification, so start there.
        router.replace('/security');
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        detail?: { path?: string }[];
      };
      const field = Array.isArray(body.detail) ? body.detail[0]?.path : undefined;
      setError(
        MESSAGES[body.code ?? ''] ??
          FIELD_MESSAGES[field ?? ''] ??
          'Sign-up failed. Please check the details and try again.',
      );
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    // method="post": a submit before the script loads must never put a password in the address.
    <form method="post" onSubmit={onSubmit} className="form card card-body">
      <h2>Your organization</h2>
      <label>
        Organization name
        <input
          name="organizationName"
          autoComplete="organization"
          placeholder="e.g. Alpha School"
          minLength={2}
          maxLength={120}
          required
          onChange={(e) => {
            if (!codeEdited) setCode(suggestCode(e.target.value));
          }}
        />
      </label>
      <label>
        Type
        <select name="type" defaultValue="school" required>
          {TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {plans.length > 0 && (
        <label>
          Plan
          <select name="planKey" defaultValue={plans.some((p) => p.key === plan) ? plan : 'basic'}>
            {plans.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}: {pkr(p.monthlyMinor)} per student a month,{' '}
                {p.maxStudents === null ? 'unlimited' : `up to ${p.maxStudents}`} students
                {p.maxTeachers !== null && `, ${p.maxTeachers} teachers`}
              </option>
            ))}
          </select>
          <span className="hint">
            Free stays free while you have up to 50 students and 5 teachers. Other plans start with
            a 14-day free trial on Basic; if you pick a bigger plan, Edura moves you to it once your
            payment is confirmed.
          </span>
        </label>
      )}
      <div className="grid-2">
        <label>
          Number of students
          <input name="students" type="number" min={0} max={100000} required />
        </label>
        <label>
          Number of teachers
          <input name="teachers" type="number" min={0} max={100000} required />
        </label>
      </div>
      <label>
        School code
        <input
          name="schoolCode"
          value={code}
          onChange={(e) => {
            setCodeEdited(true);
            setCode(e.target.value.toLowerCase());
          }}
          placeholder="alpha-school"
          pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]"
          minLength={3}
          maxLength={40}
          required
        />
        <span className="hint">
          Your students and staff will use this to sign in. Letters, numbers and hyphens only.
        </span>
      </label>

      <h2>Administrator account</h2>
      <label>
        Your name
        <input name="adminName" autoComplete="name" minLength={2} maxLength={100} required />
      </label>
      <label>
        Email
        <input
          name="email"
          type="email"
          autoComplete="username"
          placeholder="you@school.edu.pk"
          required
        />
      </label>
      <label>
        Password
        <PasswordInput
          name="password"
          autoComplete="new-password"
          minLength={10}
          maxLength={256}
          required
        />
        <span className="hint">At least 10 characters. A few random words work well.</span>
      </label>

      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn" disabled={busy}>
        {busy ? 'Creating your account…' : 'Create organization'}
      </button>
      <p className="muted">
        You will be asked to turn on two-step verification next. Already registered?{' '}
        <a href="/login">Sign in</a>
      </p>
    </form>
  );
}
