'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { CampusPicker, CredentialsCard, PrintButton } from '../../people-ui';

const MESSAGES: Record<string, string> = {
  CAMPUS_NOT_SELECTED: 'Choose the campus this person belongs to.',
  CAMPUS_NOT_ALLOWED: 'You do not have access to that campus.',
  PEOPLE_USERNAME_TAKEN: 'That username is already used. Please choose another.',
  PEOPLE_EMAIL_IN_USE:
    'The guardian’s email already belongs to another account that is not a guardian here.',
  RATE_LIMITED: 'Too many attempts. Please wait a moment and try again.',
  ACADEMICS_ROLL_NO_TAKEN: 'That roll no. is already used in this class. Choose another.',
  ACADEMICS_CLASS_FULL: 'That class is full. Raise its capacity or choose another class.',
  RESOURCE_NOT_FOUND: 'That class is not in the chosen campus. Choose a class of that campus.',
};
const FIELDS: Record<string, string> = {
  name: 'Please enter the student’s full name.',
  username: 'The username must be 3 to 30 letters, numbers, dots, dashes or underscores.',
  'guardian.name': 'Please enter the guardian’s full name.',
  'guardian.email': 'Please enter a valid guardian email address.',
  'guardian.phone': 'Please enter a Pakistani mobile number, like 0300 1234567.',
  'placement.rollNo': 'Please enter a roll no. of up to 20 characters.',
};

interface Year {
  id: string;
  name: string;
  isCurrent: boolean;
  classes: { id: string; name: string; sectionName: string }[];
}

interface Result {
  username: string;
  tempPassword: string;
  guardian: { email: string; existing: boolean; tempPassword: string | null };
}

/** "Ali Khan" -> "ali.khan" as a starting point the administrator can edit. */
const suggest = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 30);

export function AddStudentForm({
  schoolCode,
  campuses,
  years,
}: {
  schoolCode: string;
  /** Campuses to choose from at organization level; empty inside a campus. */
  campuses: { id: string; name: string }[];
  /** Academic years with their classes, current year first. */
  years: Year[];
}) {
  const router = useRouter();
  const [yearId, setYearId] = useState(years[0]?.id ?? '');
  const yearClasses = years.find((y) => y.id === yearId)?.classes ?? [];
  const anyClasses = years.some((y) => y.classes.length > 0);
  const [username, setUsername] = useState('');
  const [edited, setEdited] = useState(false);
  const [done, setDone] = useState<(Result & { name: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '');
    const name = text('name');
    try {
      const res = await fetch('/api/people/students', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          username,
          guardian: {
            name: text('guardianName'),
            email: text('guardianEmail'),
            phone: text('guardianPhone'),
          },
          campusId: text('campusId') || undefined,
          ...(text('classId')
            ? { placement: { classId: text('classId'), rollNo: text('rollNo').trim() } }
            : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<Result> & {
        code?: string;
        detail?: { path?: string }[];
      };
      if (res.ok && body.tempPassword && body.guardian && body.username) {
        setDone({ ...(body as Result), name });
        router.refresh();
      } else {
        const field = Array.isArray(body.detail) ? body.detail[0]?.path : undefined;
        setError(
          MESSAGES[body.code ?? ''] ??
            FIELDS[field ?? ''] ??
            'Could not add the student. Please check the details.',
        );
      }
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section className="card card-body">
        <p className="status warn fit">Added: pending payment</p>
        <p className="muted">
          {done.name} can sign in once the payment for this student is approved.
        </p>
        <CredentialsCard
          title={`Student: ${done.name}`}
          rows={[
            { label: 'School code', value: schoolCode },
            { label: 'Username', value: done.username },
            { label: 'Temporary password', value: done.tempPassword, secret: true },
          ]}
        />
        <CredentialsCard
          title="Guardian"
          rows={[
            { label: 'Sign in with email', value: done.guardian.email },
            done.guardian.tempPassword
              ? { label: 'Temporary password', value: done.guardian.tempPassword, secret: true }
              : {
                  label: 'Password',
                  value: 'Already has an account here: uses their current password',
                },
          ]}
          note="Passwords are shown only now. Everyone must change their temporary password the first time they sign in."
        />
        <div className="row">
          <PrintButton />
          <button
            type="button"
            className="btn secondary no-print"
            onClick={() => {
              setDone(null);
              setUsername('');
              setEdited(false);
            }}
          >
            Add another
          </button>
          <Link className="btn no-print" href="/students">
            Back to students
          </Link>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <CampusPicker campuses={campuses} />
      <h2>Student</h2>
      <label>
        Full name
        <input
          name="name"
          autoComplete="off"
          minLength={2}
          maxLength={100}
          required
          onChange={(e) => {
            if (!edited) setUsername(suggest(e.target.value));
          }}
        />
      </label>
      <label>
        Username
        <input
          value={username}
          onChange={(e) => {
            setEdited(true);
            setUsername(e.target.value.toLowerCase());
          }}
          autoComplete="off"
          pattern="[a-z0-9][a-z0-9._\-]{2,29}"
          minLength={3}
          maxLength={30}
          required
        />
        <span className="hint">
          The student signs in with school code <strong>{schoolCode}</strong> and this username. No
          email needed.
        </span>
      </label>

      <h2>Class</h2>
      {anyClasses ? (
        <>
          <div className="grid-2 tight">
            <label>
              Academic year
              <select value={yearId} onChange={(e) => setYearId(e.target.value)}>
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                    {y.isCurrent ? ' (current)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Class and section
              <select name="classId" key={yearId} defaultValue="" required>
                <option value="" disabled>
                  {yearClasses.length ? 'Choose…' : 'No classes in this year'}
                </option>
                {yearClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.sectionName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Roll no.
            <input name="rollNo" autoComplete="off" maxLength={20} placeholder="e.g. 12" required />
            <span className="hint">
              Must not be used by another student in this class. The student joins the class with
              this roll no. as soon as their account is activated.
            </span>
          </label>
        </>
      ) : (
        <p className="notice">
          There are no classes yet, so this student will be added without one. Create the academic
          year and its classes under{' '}
          <Link href="/academics/classes">Classes &amp; Year Groups</Link> to give students a class
          and roll no. when you add them.
        </p>
      )}

      <h2>Guardian</h2>
      <p className="muted">
        Every student needs a guardian. Updates, results and announcements go to them. If this
        guardian is already here (a brother or sister), they are linked, not duplicated.
      </p>
      <label>
        Guardian’s full name
        <input name="guardianName" autoComplete="off" minLength={2} maxLength={100} required />
      </label>
      <label>
        Guardian’s email
        <input name="guardianEmail" type="email" autoComplete="off" required />
      </label>
      <label>
        Guardian’s mobile number
        <input
          name="guardianPhone"
          type="tel"
          autoComplete="off"
          placeholder="0300 1234567"
          required
        />
      </label>

      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Adding…' : 'Add student'}
        </button>
        <Link className="btn secondary" href="/students">
          Cancel
        </Link>
      </div>
    </form>
  );
}
