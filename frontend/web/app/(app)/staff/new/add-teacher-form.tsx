'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { CampusPicker, CredentialsCard, PrintButton } from '../../people-ui';

const MESSAGES: Record<string, string> = {
  CAMPUS_NOT_SELECTED: 'Choose the campus this person belongs to.',
  CAMPUS_NOT_ALLOWED: 'You do not have access to that campus.',
  PEOPLE_EMAIL_IN_USE: 'That email already belongs to another Edura account.',
  PEOPLE_STAFF_LIMIT_REACHED:
    'This institution has reached its limit of free teacher accounts for now.',
  VALIDATION_FAILED: 'Please enter the teacher’s full name and a valid email address.',
  ROLE_GRANT_EXCEEDS_HELD: 'You cannot give someone more access than you have yourself.',
  RATE_LIMITED: 'Too many attempts. Please wait a moment and try again.',
};

export function AddTeacherForm({
  customRoles,
  campuses,
}: {
  customRoles: { key: string; name: string }[];
  /** Campuses to choose from at organization level; empty inside a campus. */
  campuses: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [created, setCreated] = useState<{ name: string; email: string; password: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '');
    try {
      const res = await fetch('/api/people/staff', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          email: String(f.get('email') ?? ''),
          roleKey: String(f.get('roleKey') ?? 'teacher'),
          campusId: String(f.get('campusId') ?? '') || undefined,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        email?: string;
        tempPassword?: string;
      };
      if (res.ok && body.tempPassword) {
        setCreated({ name, email: body.email ?? '', password: body.tempPassword });
        router.refresh();
      } else {
        setError(MESSAGES[body.code ?? ''] ?? 'Could not add the staff member. Please try again.');
      }
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <section className="card card-body">
        <p className="status ok fit">Teacher added</p>
        <CredentialsCard
          title={created.name}
          rows={[
            { label: 'Sign in with email', value: created.email },
            { label: 'Temporary password', value: created.password, secret: true },
          ]}
          note="Give these to the teacher. The password is shown only now, and they must change it the first time they sign in."
        />
        <div className="row">
          <PrintButton />
          <button type="button" className="btn secondary no-print" onClick={() => setCreated(null)}>
            Add another
          </button>
          <Link className="btn no-print" href="/staff">
            Back to staff
          </Link>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <CampusPicker campuses={campuses} />
      <label>
        Full name
        <input name="name" autoComplete="off" minLength={2} maxLength={100} required />
      </label>
      <label>
        Role
        <select name="roleKey" defaultValue="teacher">
          <option value="teacher">Teacher</option>
          <option value="administrator">School Administrator</option>
          <option value="principal">Principal</option>
          <option value="accountant">Accountant</option>
          <option value="librarian">Librarian</option>
          <option value="campus_admin">Campus Administrator</option>
          {customRoles.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Email
        <input
          name="email"
          type="email"
          autoComplete="off"
          placeholder="teacher@school.edu.pk"
          required
        />
        <span className="hint">
          They sign in with this email. We create a temporary password for you to hand over.
        </span>
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Adding…' : 'Add teacher'}
        </button>
        <Link className="btn secondary" href="/staff">
          Cancel
        </Link>
      </div>
    </form>
  );
}
