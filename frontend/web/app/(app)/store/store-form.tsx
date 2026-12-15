'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { Stepper } from '@/components/watermelon/stepper';
import { pkr } from '../../../lib/format';
import { customFormFields, type Def } from '../custom-values';
import { CampusChoice, FieldInput } from '../kit';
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
    guardian: { email: string | null; username: string | null; tempPassword: string | null };
  }[];
}

export function StoreForm({
  schoolCode,
  price,
  classes,
  customFields,
  quote,
  waiting,
  forms,
}: {
  schoolCode: string;
  price: {
    perStudentMinor: number;
    enrollmentMinor: number;
    monthShareMinor: number;
    daysLeft: number;
    month: string;
  };
  classes: { id: string; name: string }[];
  /** The school's own student fields, asked on every enrolment form. */
  customFields: Def[];
  /** Adding to an existing quote instead of posting a new one. */
  quote: { id: string; label: string } | null;
  /** Students added before the Student Store, on no quote: tick to add them as they are. */
  waiting: { userId: string; name: string; detail: string }[];
  /** On /store/forms: open with this many blank enrolment forms (the "how many" step is done). */
  forms?: number;
}) {
  const { perStudentMinor } = price;
  const breakdown = `${pkr(price.enrollmentMinor)} enrolment + ${pkr(price.monthShareMinor)} for the ${price.daysLeft} day${price.daysLeft === 1 ? '' : 's'} left in ${price.month}`;
  const next = useRef(0);
  const [keys, setKeys] = useState<number[]>(() =>
    Array.from({ length: Math.min(forms ?? 0, MAX) }, () => next.current++),
  );
  // Adding to a quote needs no "how many" step: tick existing students or add forms one by one.
  const [started] = useState(Boolean(quote) || forms !== undefined);
  const [picked, setPicked] = useState<string[]>([]);
  const total = keys.length + picked.length;
  const [count, setCount] = useState(quote ? 1 : 10);
  const [error, setError] = useState<{ row?: number; existing?: number; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);

  const make = (n: number) => Array.from({ length: n }, () => next.current++);
  const add = (n = 1) => setKeys((k) => [...k, ...make(Math.min(n, MAX - k.length))]);
  const router = useRouter();
  // The "how many" step lives on /store; the forms open on their own page, /store/forms.
  const setStarted = (_: true) => router.push(`/store/forms?count=${count}`);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const v = (k: number, field: string) => String(f.get(`${k}.${field}`) ?? '').trim();
    const students = keys.map((k) => {
      const custom = Object.fromEntries(
        customFields.flatMap((d) =>
          v(k, `custom.${d.key}`) ? [[d.key, v(k, `custom.${d.key}`)]] : [],
        ),
      );
      return {
        name: v(k, 'name'),
        username: v(k, 'username'),
        guardian: {
          name: v(k, 'gname'),
          email: v(k, 'gemail') || undefined,
          phone: v(k, 'gphone'),
        },
        ...(v(k, 'classId')
          ? { placement: { classId: v(k, 'classId'), rollNo: v(k, 'rollNo') } }
          : {}),
        ...(Object.keys(custom).length ? { custom } : {}),
      };
    });
    const campusId = String(f.get('campusId') ?? '') || undefined;
    try {
      const res = await fetch(quote ? `/api/quotes/${quote.id}/students` : '/api/quotes', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ students, existing: picked, campusId }),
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
      const ex = /^existing\.(\d+)$/.exec(path);
      if (ex) {
        // The server de-duplicates in order, so the index matches the ticked list.
        const i = Number(ex[1]);
        const id = [...new Set(picked)][i];
        setError({
          existing: waiting.findIndex((w) => w.userId === id),
          text: 'already on another quote or no longer pending. Untick and reload.',
        });
      } else if (m) {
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
            <strong>{created.label}</strong>.
            {created.students.length > 0
              ? ' Print or save the new students’ sign-in details now: the passwords are shown only once.'
              : ' Students who were already added keep the sign-in details you were given then.'}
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
              { label: 'Organization code', value: schoolCode },
              { label: 'Username', value: s.username },
              { label: 'Temporary password', value: s.tempPassword, secret: true },
              { label: 'Guardian sign-in', value: s.guardian.email ?? s.guardian.username ?? '' },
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

  if (!started) {
    return (
      <form
        className="form card card-body narrow-page"
        onSubmit={(e) => {
          e.preventDefault();
          add(count);
          setStarted(true);
        }}
      >
        <label>
          How many students do you want to enrol?
          <div className="row">
            <Stepper value={count} min={waiting.length ? 0 : 1} max={MAX} onChange={setCount} />
            <span className="hint">or type a number:</span>
          </div>
          <input
            type="number"
            min={waiting.length ? 0 : 1}
            max={MAX}
            value={count}
            onChange={(e) =>
              setCount(Math.max(waiting.length ? 0 : 1, Math.min(MAX, Number(e.target.value) || 0)))
            }
            required
          />
          <span className="hint">
            {pkr(perStudentMinor)} per student today: {breakdown} (PKR 30 a month, charged by the
            day). You can add or remove students before posting.
          </span>
        </label>
        <p>
          Estimated total: <strong>{pkr(count * perStudentMinor)}</strong>
        </p>
        {waiting.length > 0 && (
          <p className="hint">
            {waiting.length} student{waiting.length === 1 ? ' was' : 's were'} added before and{' '}
            {waiting.length === 1 ? 'is' : 'are'} on no quote yet: you can tick{' '}
            {waiting.length === 1 ? 'them' : 'them'} on the next step without filling anything in.
          </p>
        )}
        <button type="submit" className="btn">
          {count
            ? `Fill in ${count} enrolment form${count === 1 ? '' : 's'}`
            : 'Continue with students already added'}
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
      {waiting.length > 0 && (
        <fieldset className="card card-body choice">
          <legend className="store-legend">
            Students already added (no need to fill in again)
          </legend>
          {waiting.map((w, i) => (
            <label key={w.userId} className="check">
              <input
                type="checkbox"
                checked={picked.includes(w.userId)}
                onChange={(e) =>
                  setPicked((p) =>
                    e.target.checked ? [...p, w.userId] : p.filter((x) => x !== w.userId),
                  )
                }
              />
              <span>
                {w.name}
                {w.detail && <small className="muted"> · {w.detail}</small>}
              </span>
              {error?.existing === i && (
                <span role="alert" className="alert">
                  {error.text}
                </span>
              )}
            </label>
          ))}
        </fieldset>
      )}
      {keys.map((k, i) => (
        <fieldset
          key={k}
          id={`student-${k}`}
          className={`card card-body form store-card${error?.row === i ? ' has-error' : ''}`}
        >
          <legend className="store-legend">
            Student {i + 1}
            {total > 1 && (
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
              Guardian's email (optional)
              <input name={`${k}.gemail`} type="email" autoComplete="off" />
              <span className="hint">
                Without an email, Edura makes the guardian a username. They add and confirm an email
                when they first sign in.
              </span>
            </label>
            <label>
              Guardian's phone
              <input name={`${k}.gphone`} type="tel" required placeholder="0300 1234567" />
            </label>
            {customFormFields(customFields).map((fd) => (
              <FieldInput key={fd.name} fd={{ ...fd, name: `${k}.${fd.name}` }} />
            ))}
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
          + Add a new student
        </button>
        <p>
          {total} student{total === 1 ? '' : 's'} × {pkr(perStudentMinor)} ={' '}
          <strong>{pkr(total * perStudentMinor)}</strong>
          <span className="hint" title={breakdown}>
            {' '}
            ({breakdown}; final price is worked out when you post)
          </span>
        </p>
        {error && error.row === undefined && (
          <p role="alert" className="alert">
            {error.text}
          </p>
        )}
        <button type="submit" className="btn" disabled={busy || total === 0}>
          {busy
            ? 'Posting…'
            : quote
              ? `Add ${total} to ${quote.label}`
              : `Post quote for ${total} student${total === 1 ? '' : 's'}`}
        </button>
      </div>
    </form>
  );
}
