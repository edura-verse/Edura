'use client';

import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import { pkr } from '../../../lib/format';
import { CampusChoice } from '../kit';
import { CredentialsCard, PrintButton } from '../people-ui';

const MAX = 200;

/** Why one student's form was refused (the server says which form: "students.6"). */
const ROW_ERRORS: Record<string, string> = {
  PEOPLE_USERNAME_TAKEN: 'that username is already used. Choose another.',
  PEOPLE_EMAIL_IN_USE: "the guardian's email belongs to a staff account. Use another email.",
  ACADEMICS_CLASS_FULL: 'that class is full.',
  ACADEMICS_ROLL_NO_TAKEN: 'that roll no. is taken in the class.',
  RESOURCE_NOT_FOUND: 'that class is not in this campus.',
  CAMPUS_NOT_SELECTED: 'choose the campus first.',
};
const FIELD_ERRORS: Record<string, string> = {
  name: 'full name (2 to 100 characters)',
  username: 'username (3 to 30 letters, numbers, dot, dash or underscore)',
  guardian: 'guardian details',
  phone: "guardian's phone (a Pakistani mobile number, e.g. 0300 1234567)",
  email: "guardian's email",
  rollNo: 'roll no.',
  classId: 'class',
};

interface Created {
  label: string;
  id: string;
  students: {
    name: string;
    username: string;
    tempPassword: string;
    guardian: { email: string; tempPassword: string | null };
  }[];
}

export function StoreForm({
  schoolCode,
  perStudentMinor,
  classes,
  quote,
}: {
  schoolCode: string;
  perStudentMinor: number;
  classes: { id: string; name: string }[];
  /** Adding to an existing quote instead of posting a new one. */
  quote: { id: string; label: string } | null;
}) {
  const next = useRef(0);
  const [keys, setKeys] = useState<number[]>([]);
  const [count, setCount] = useState(quote ? 1 : 10);
  const [error, setError] = useState<{ row?: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);

  const make = (n: number) => Array.from({ length: n }, () => next.current++);
  const add = (n = 1) => setKeys((k) => [...k, ...make(Math.min(n, MAX - k.length))]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const v = (k: number, field: string) => String(f.get(`${k}.${field}`) ?? '').trim();
    const students = keys.map((k) => ({
      name: v(k, 'name'),
      username: v(k, 'username'),
      guardian: { name: v(k, 'gname'), email: v(k, 'gemail'), phone: v(k, 'gphone') },
      ...(v(k, 'classId')
        ? { placement: { classId: v(k, 'classId'), rollNo: v(k, 'rollNo') } }
        : {}),
    }));
    const campusId = String(f.get('campusId') ?? '') || undefined;
    try {
      const res = await fetch(quote ? `/api/quotes/${quote.id}/students` : '/api/quotes', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ students, campusId }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        detail?: { path?: string; message?: string }[];
        id?: string;
        label?: string;
        students?: Created['students'];
      };
      if (res.ok) {
        setCreated({
          id: body.id ?? quote?.id ?? '',
          label: body.label ?? quote?.label ?? '',
          students: body.students ?? [],
        });
        window.scrollTo({ top: 0 });
        return;
      }
      // "students.6" or "students.6.guardian.phone": point at that form.
      const path = body.detail?.[0]?.path ?? '';
      const m = /^students\.(\d+)(?:\.(.+))?$/.exec(path);
      if (m) {
        const row = Number(m[1]);
        const field = m[2]?.split('.').pop() ?? '';
        const why =
          ROW_ERRORS[body.detail?.[0]?.message ?? ''] ??
          (field ? `please check the ${FIELD_ERRORS[field] ?? field}.` : 'please check this form.');
        setError({ row, text: `Student ${row + 1}: ${why}` });
        document.getElementById(`student-${keys[row]}`)?.scrollIntoView({ block: 'center' });
      } else {
        setError({
          text:
            body.code === 'CAMPUS_NOT_SELECTED'
              ? 'Choose the campus these students belong to.'
              : body.code === 'QUOTE_LOCKED'
                ? 'This quote is already approved; start a new quote for more students.'
                : 'Could not post the quote. Please check the forms and try again.',
        });
      }
    } catch {
      setError({ text: 'Could not reach the server. Please try again.' });
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <section className="stack">
        <div className="card card-body stack-sm">
          <p className="status warn fit">
            {quote ? `Added to ${created.label}` : `Quote ${created.label} posted`}: pending payment
          </p>
          <p>
            These students can sign in once Edura approves the payment for{' '}
            <strong>{created.label}</strong>. Print or save their sign-in details now: the passwords
            are shown only once.
          </p>
          <div className="row no-print">
            <PrintButton />
            <Link className="btn" href={`/quotes/${created.id}`}>
              Open the quote
            </Link>
          </div>
        </div>
        {created.students.map((s) => (
          <CredentialsCard
            key={s.username}
            title={s.name}
            rows={[
              { label: 'School code', value: schoolCode },
              { label: 'Username', value: s.username },
              { label: 'Temporary password', value: s.tempPassword, secret: true },
              { label: 'Guardian sign-in', value: s.guardian.email },
              s.guardian.tempPassword
                ? { label: 'Guardian password', value: s.guardian.tempPassword, secret: true }
                : {
                    label: 'Guardian password',
                    value: 'Already has an account: their current password',
                  },
            ]}
          />
        ))}
      </section>
    );
  }

  if (!keys.length) {
    return (
      <form
        className="form card card-body narrow-page"
        onSubmit={(e) => {
          e.preventDefault();
          add(count);
        }}
      >
        <label>
          How many students do you want to enrol?
          <input
            type="number"
            min={1}
            max={MAX}
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(MAX, Number(e.target.value) || 1)))}
            required
          />
          <span className="hint">
            {pkr(perStudentMinor)} per student today (PKR 20 enrolment + this month's share of PKR
            30). You can add or remove students before posting.
          </span>
        </label>
        <p>
          Estimated total: <strong>{pkr(count * perStudentMinor)}</strong>
        </p>
        <button type="submit" className="btn">
          Fill in {count} enrolment form{count === 1 ? '' : 's'}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={onSubmit} className="stack">
      {!quote && (
        <div className="card card-body">
          <CampusChoice kind="one" />
        </div>
      )}
      {keys.map((k, i) => (
        <fieldset
          key={k}
          id={`student-${k}`}
          className={`card card-body form store-card${error?.row === i ? ' has-error' : ''}`}
        >
          <legend className="store-legend">
            Student {i + 1}
            {keys.length > 1 && (
              <button
                type="button"
                className="btn small secondary"
                onClick={() => {
                  setKeys((ks) => ks.filter((x) => x !== k));
                  setError(null);
                }}
              >
                Remove
              </button>
            )}
          </legend>
          <div className="grid-2">
            <label>
              Full name
              <input name={`${k}.name`} required minLength={2} maxLength={100} autoComplete="off" />
            </label>
            <label>
              Username
              <input
                name={`${k}.username`}
                required
                pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,29}"
                maxLength={30}
                autoComplete="off"
                placeholder="e.g. ali.raza"
              />
            </label>
            <label>
              Class <span className="hint">(optional)</span>
              <select name={`${k}.classId`} defaultValue="">
                <option value="">— choose later —</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Roll no. <span className="hint">(with a class)</span>
              <input name={`${k}.rollNo`} maxLength={20} />
            </label>
            <label>
              Guardian's name
              <input
                name={`${k}.gname`}
                required
                minLength={2}
                maxLength={100}
                autoComplete="off"
              />
            </label>
            <label>
              Guardian's email
              <input name={`${k}.gemail`} type="email" required autoComplete="off" />
            </label>
            <label>
              Guardian's phone
              <input name={`${k}.gphone`} type="tel" required placeholder="0300 1234567" />
            </label>
          </div>
          {error?.row === i && (
            <p role="alert" className="alert">
              {error.text}
            </p>
          )}
        </fieldset>
      ))}
      <div className="card card-body store-total">
        <button
          type="button"
          className="btn secondary"
          onClick={() => add()}
          disabled={keys.length >= MAX}
        >
          + Add another student
        </button>
        <p>
          {keys.length} student{keys.length === 1 ? '' : 's'} × {pkr(perStudentMinor)} ={' '}
          <strong>{pkr(keys.length * perStudentMinor)}</strong>
          <span className="hint"> (final price is worked out when you post)</span>
        </p>
        {error && error.row === undefined && (
          <p role="alert" className="alert">
            {error.text}
          </p>
        )}
        <button type="submit" className="btn" disabled={busy}>
          {busy
            ? 'Posting…'
            : quote
              ? `Add ${keys.length} to ${quote.label}`
              : `Post quote for ${keys.length} student${keys.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </form>
  );
}
