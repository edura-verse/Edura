'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems } from '../../../../lib/client';
import { DateInput } from '../../../date-input';
import { customFormFields, type Def } from '../../custom-values';
import { CampusChoice, FieldInput } from '../../kit';
import { CredentialsCard, PrintButton } from '../../people-ui';

/** What the form calls each field, for "Please check Phone: ..." messages. */
const LABELS: Record<string, string> = {
  name: 'Full name',
  email: 'Email',
  roleKey: 'Role',
  campusId: 'Campus',
  designation: 'Designation',
  department: 'Department',
  phone: 'Phone',
  qualifications: 'Qualifications',
  specialization: 'Specialization',
  subjectIds: 'Subjects',
  joinedOn: 'Joining date',
  salaryMinor: 'Monthly salary',
};

const MESSAGES: Record<string, string> = {
  CAMPUS_NOT_SELECTED: 'Choose the campus this person belongs to.',
  CAMPUS_NOT_ALLOWED: 'You do not have access to that campus.',
  PEOPLE_EMAIL_IN_USE: 'That email already belongs to another Edura account.',
  PLAN_TEACHER_LIMIT:
    'Your plan allows no more teachers. Archive teachers who have left, or ask for a bigger plan under Finance, Upgrade Plan.',
  VALIDATION_FAILED:
    'Please check the details: a full name, a valid email, the monthly salary, and (if given) a Pakistani mobile number like 0300 1234567.',
  CAMPUS_SHARED_OWNER_ONLY:
    'Only the super admin can add staff to all campuses. Choose one campus.',
  RESOURCE_CONFLICT: 'That employee ID is already used by someone else.',
  ROLE_GRANT_EXCEEDS_HELD: 'You cannot give someone more access than you have yourself.',
  RATE_LIMITED: 'Too many attempts. Please wait a moment and try again.',
};

export function AddTeacherForm({
  customRoles,
  subjects,
  fields,
  code,
}: {
  /** The organization code, given with a username. */
  code: string;
  customRoles: { key: string; name: string }[];
  /** Subjects to choose from for "Subjects they will teach". */
  subjects: { id: string; name: string; code: string | null }[];
  /** The school's own staff fields. */
  fields: Def[];
}) {
  const router = useRouter();
  const [created, setCreated] = useState<{
    name: string;
    login: { label: string; value: string }[];
    password: string;
    employeeId: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '');
    const text = (k: string) => String(f.get(k) ?? '').trim() || undefined;
    const salary = text('salary');
    const details = {
      designation: text('designation'),
      department: text('department'),
      phone: text('phone'),
      qualifications: text('qualifications'),
      specialization: text('specialization'),
      joinedOn: text('joinedOn'),
      salaryMinor: salary === undefined ? undefined : Math.round(Number(salary) * 100),
      subjectIds: f.getAll('subjectIds').map(String),
      custom: Object.fromEntries(
        fields.flatMap((d) => {
          const v = text(`custom.${d.key}`);
          return v === undefined ? [] : [[d.key, v]];
        }),
      ),
    };
    try {
      const res = await fetch('/api/people/staff', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          email: text('email'),
          roleKey: String(f.get('roleKey') ?? 'teacher'),
          campusId: String(f.get('campusId') ?? '') || undefined,
          details,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        detail?: unknown;
        email?: string | null;
        username?: string | null;
        tempPassword?: string;
        employeeId?: string;
      };
      if (res.ok && body.tempPassword) {
        setCreated({
          name,
          login: body.username
            ? [
                { label: 'Organization code', value: code },
                { label: 'Username', value: body.username },
              ]
            : [{ label: 'Sign in with email', value: body.email ?? '' }],
          password: body.tempPassword,
          employeeId: body.employeeId ?? '',
        });
        router.refresh();
      } else {
        setError(
          fieldProblems(body, {
            ...LABELS,
            ...Object.fromEntries(fields.map((d) => [d.key, d.label])),
          }) ??
            MESSAGES[body.code ?? ''] ??
            'Could not add the staff member. Please try again.',
        );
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
            { label: 'Employee ID', value: created.employeeId },
            ...created.login,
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
      {/* Staff may work at every campus: the owner can choose "All campuses". */}
      <CampusChoice kind="shared" />
      <label>
        Full name
        <input name="name" autoComplete="off" minLength={2} maxLength={100} required />
      </label>
      <label>
        Role
        <select name="roleKey" defaultValue="teacher">
          <option value="teacher">Teacher</option>
          <option value="administrator">Administrator</option>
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
        Email (optional)
        <input name="email" type="email" autoComplete="off" placeholder="teacher@example.edu.pk" />
        <span className="hint">
          They sign in with it and confirm it. Without one, Edura makes them a username. We create a
          temporary password for you to hand over.
        </span>
      </label>
      <p className="hint">
        Employee ID: given automatically from your organization's name (like DEM-0001) when you add
        them.
      </p>
      <label>
        Designation <span className="hint">(optional)</span>
        <input name="designation" maxLength={100} placeholder="e.g. Senior Teacher" />
      </label>
      <label>
        Department <span className="hint">(optional)</span>
        <input name="department" maxLength={100} placeholder="e.g. Science" />
      </label>
      <label>
        Specialization <span className="hint">(optional)</span>
        <input
          name="specialization"
          maxLength={200}
          placeholder="e.g. Physics, O-level Mathematics"
        />
      </label>
      {subjects.length > 0 && (
        <fieldset className="choice">
          <legend>
            Subjects they will teach <span className="hint">(optional)</span>
          </legend>
          {subjects.map((j) => (
            <label key={j.id} className="check">
              <input type="checkbox" name="subjectIds" value={j.id} />
              <span>{j.code ? `${j.name} (${j.code})` : j.name}</span>
            </label>
          ))}
        </fieldset>
      )}
      <label>
        Phone <span className="hint">(optional)</span>
        <input name="phone" type="tel" placeholder="0300 1234567" />
      </label>
      <label>
        Qualifications <span className="hint">(optional)</span>
        <textarea
          name="qualifications"
          rows={2}
          maxLength={300}
          placeholder="e.g. M.Sc Physics, B.Ed"
        />
      </label>
      <label>
        Joining date <span className="hint">(optional)</span>
        <DateInput name="joinedOn" />
      </label>
      <label>
        Monthly salary (PKR)
        <input name="salary" type="number" min={0} step="0.01" placeholder="e.g. 45000" required />
        <span className="hint">Only people who manage staff can see it.</span>
      </label>
      {customFormFields(fields).map((fd) => (
        <FieldInput key={fd.name} fd={fd} />
      ))}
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
