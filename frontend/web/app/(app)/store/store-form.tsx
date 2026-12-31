'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { messageFor } from '../../../lib/client';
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
  'student.phone': "student's phone (a Pakistani mobile number, e.g. 0300 1234567)",
  'student.email': "student's email",
  rollNo: 'roll no.',
  classId: 'class',
};

const STEPS = [
  ['How many', 'Choose a number of students'],
  ['Fill in the forms', 'One short form per student'],
  ['Post the quote', 'Edura approves the payment'],
] as const;

/** Where the school is in buying student places. Not shown when adding to an existing quote. */
function StoreSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol className="store-steps" aria-label="Steps">
      {STEPS.map(([title, note], i) => {
        const n = i + 1;
        return (
          <li
            key={title}
            className={n === current ? 'on' : n < current ? 'done' : undefined}
            aria-current={n === current ? 'step' : undefined}
          >
            {n === 1 && current === 2 ? (
              // While the forms are open, "How many" is the way back (nothing is posted yet).
              <Link className="step-back" href="/store" aria-label="Back to step 1: How many">
                <span className="mono-label">Step {n}</span>
                <strong>{title}</strong>
                <small>{note}</small>
              </Link>
            ) : (
              <>
                <span className="mono-label">Step {n}</span>
                <strong>{title}</strong>
                <small>{note}</small>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** A quote of this school that is not approved yet: new students can be merged into it. */
export interface OpenQuote {
  id: string;
  label: string;
  campusId: string;
  campus: string;
  students: number;
  totalMinor: number;
  status: 'awaiting_owner' | 'submitted';
}

interface Created {
  label: string;
  id: string;
  /** Taken free during the trial: active at once, on no quote. */
  free?: boolean;
  /** Set when the students were merged into an earlier quote: how big that one bill now is. */
  merged?: { students: number; totalMinor: number | null };
  students: {
    name: string;
    username: string;
    tempPassword: string;
    guardian: { email: string | null; username: string | null; tempPassword: string | null };
  }[];
}

/** The sign-in details of students just enrolled. */
function NewSignIns({
  schoolCode,
  students,
}: {
  schoolCode: string;
  students: Created['students'];
}) {
  return students.map((s) => (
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
          : { label: 'Guardian password', value: 'Already has an account: their current password' },
      ]}
    />
  ));
}

export function StoreForm({
  schoolCode,
  price,
  classes,
  customFields,
  quote,
  waiting,
  forms,
  open,
  trialLeft,
}: {
  schoolCode: string;
  price: {
    perStudentMinor: number;
    enrollmentMinor: number;
    monthShareMinor: number;
    monthlyMinor: number;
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
  /** Quotes not approved yet. Posting a new quote asks whether to merge into one of these. */
  open: OpenQuote[];
  /** Free places of a running trial (null: no trial). */
  trialLeft: number | null;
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
  // The same test the server makes: the new forms must fit (waiting students already count).
  const fits = (n: number) => trialLeft !== null && n <= trialLeft;
  const freeNow = fits(keys.length) && total > 0;
  const [count, setCount] = useState(quote ? 1 : 10);
  const [error, setError] = useState<{ row?: number; existing?: number; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  // The earlier unpaid quotes of the chosen campus, asked about before a new quote is posted.
  const [ask, setAsk] = useState<OpenQuote[]>([]);
  const [pick, setPick] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const draft = useRef<{ students: unknown[]; campusId?: string } | null>(null);

  const make = (n: number) => Array.from({ length: n }, () => next.current++);
  const add = (n = 1) => setKeys((k) => [...k, ...make(Math.min(n, MAX - k.length))]);
  const router = useRouter();
  // The "how many" step lives on /store; the forms open on their own page, /store/forms.
  const setStarted = (_: true) => router.push(`/store/forms?count=${count}`);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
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
        email: v(k, 'semail') || undefined,
        phone: v(k, 'sphone') || undefined,
        guardian: {
          name: v(k, 'gname'),
          email: v(k, 'gemail') || undefined,
          phone: v(k, 'gphone') || undefined,
        },
        ...(v(k, 'classId')
          ? { placement: { classId: v(k, 'classId'), rollNo: v(k, 'rollNo') } }
          : {}),
        ...(Object.keys(custom).length ? { custom } : {}),
      };
    });
    const campusId = String(f.get('campusId') ?? '') || undefined;
    draft.current = { students, campusId };
    // A new quote while an earlier one is not approved yet: ask whether it was paid before posting.
    const earlier =
      quote || fits(students.length)
        ? []
        : open.filter((q) => !campusId || q.campusId === campusId);
    if (earlier.length) {
      setAsk(earlier);
      setPick(0);
      dialog.current?.showModal();
      return;
    }
    await post(null);
  }

  /** Posts the draft: as a new quote, or merged into `target` (or the quote being added to). */
  async function post(target: OpenQuote | null) {
    const d = draft.current;
    if (!d) return;
    dialog.current?.close();
    setBusy(true);
    setError(null);
    const into = quote ?? target;
    try {
      const res = await fetch(into ? `/api/quotes/${into.id}/students` : '/api/quotes', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ students: d.students, existing: picked, campusId: d.campusId }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        detail?: { path?: string; message?: string }[];
        id?: string;
        label?: string;
        students?: Created['students'];
        free?: boolean;
      };
      if (res.ok) {
        let merged: Created['merged'];
        if (target && !body.free) {
          // The quote as it now stands: its students and re-priced total.
          const now = (await fetch(`/api/quotes/${target.id}`, { credentials: 'same-origin' })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)) as { students?: number; totalMinor?: number } | null;
          merged = {
            students: now?.students ?? target.students + total,
            totalMinor: now?.totalMinor ?? null,
          };
        }
        setCreated({
          id: body.id ?? into?.id ?? '',
          label: body.label ?? into?.label ?? '',
          students: body.students ?? [],
          merged,
          free: body.free,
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
        const last = m[2]?.split('.').pop() ?? '';
        // "students.6.phone" is the student's own; "students.6.guardian.phone" the guardian's.
        const field = m[2] === 'phone' || m[2] === 'email' ? `student.${last}` : last;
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
                ? target
                  ? `${target.label} was approved in the meantime. Post these students as a new quote.`
                  : 'This quote is already approved; start a new quote for more students.'
                : 'Could not enrol these students. Please check the forms and try again.',
        });
      }
    } catch {
      setError({ text: messageFor('NETWORK') });
    } finally {
      setBusy(false);
    }
  }

  // The quote steps are not shown while the order is free.
  const steps =
    quote || created?.free || (!created && fits(started ? keys.length : count)) ? null : (
      <StoreSteps current={created ? 3 : started ? 2 : 1} />
    );

  if (created?.free) {
    return (
      <section className="stack">
        <div className="card card-body stack-sm">
          <p className="status ok fit">Enrolled free during your trial</p>
          <p>
            These students can sign in now. You are asked to pay for them after the trial ends.
            {created.students.length > 0
              ? ' Print or save their sign-in details now: the passwords are shown only once. You can make new ones later under Students, Import, export, bulk.'
              : ''}
          </p>
          <div className="row no-print">
            <PrintButton />
            <Link className="btn" href="/students">
              Open students
            </Link>
          </div>
        </div>
        <NewSignIns schoolCode={schoolCode} students={created.students} />
      </section>
    );
  }

  if (created) {
    return (
      <section className="stack">
        {steps}
        <div className="card card-body stack-sm">
          <p className="status warn fit">
            {quote || created.merged
              ? `Added to ${created.label}`
              : `Quote ${created.label} posted`}
            : pending payment
          </p>
          {created.merged && (
            <p>
              <strong>{created.label}</strong> now covers {created.merged.students} students
              {created.merged.totalMinor !== null && (
                <>
                  : <strong>{pkr(created.merged.totalMinor)}</strong> in total
                </>
              )}
              . One bill to pay, no need to pay the earlier students separately.
            </p>
          )}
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
        <NewSignIns schoolCode={schoolCode} students={created.students} />
      </section>
    );
  }

  if (!started) {
    const min = waiting.length ? 0 : 1;
    const enrolment = count * price.enrollmentMinor;
    const monthShare = count * price.monthShareMinor;
    const days = `${price.daysLeft} day${price.daysLeft === 1 ? '' : 's'}`;
    return (
      <>
        {steps}
        <div className="store-start">
          <form
            className="form card card-body store-count"
            onSubmit={(e) => {
              e.preventDefault();
              add(count);
              setStarted(true);
            }}
          >
            <div className="store-count-q">How many students do you want to enrol?</div>
            <div className="store-counter">
              <button
                type="button"
                aria-label="One fewer"
                onClick={() => setCount((c) => Math.max(min, c - 1))}
                disabled={count <= min}
              >
                −
              </button>
              <output className="store-num" htmlFor="store-count" aria-live="polite">
                {count}
              </output>
              <button
                type="button"
                className="plus"
                aria-label="One more"
                onClick={() => setCount((c) => Math.min(MAX, c + 1))}
                disabled={count >= MAX}
              >
                +
              </button>
            </div>
            <div className="store-type">
              <label>
                Or type a number
                <input
                  id="store-count"
                  type="number"
                  min={min}
                  max={MAX}
                  value={count}
                  onChange={(e) =>
                    setCount(Math.max(min, Math.min(MAX, Number(e.target.value) || 0)))
                  }
                  required
                />
              </label>
              <p className="hand-note">you can add or remove students before posting</p>
            </div>
            {waiting.length > 0 && (
              <p className="hint">
                {waiting.length} student{waiting.length === 1 ? ' was' : 's were'} added before and{' '}
                {waiting.length === 1 ? 'is' : 'are'} on no quote yet: you can tick{' '}
                {waiting.length === 1 ? 'them' : 'them'} on the next step without filling anything
                in.
              </p>
            )}
            <div className="store-go">
              <button type="submit" className="btn">
                {count
                  ? `Fill in ${count} enrolment form${count === 1 ? '' : 's'}`
                  : 'Continue with students already added'}
              </button>
            </div>
          </form>
          {fits(count) && count > 0 ? (
            <aside className="store-slip" aria-label="What you pay today">
              <p className="mono-label store-slip-kicker">Today</p>
              <p className="store-slip-per">{pkr(0)}</p>
              <hr />
              <p>
                {count} student{count === 1 ? '' : 's'}, free during your trial
              </p>
              <p className="hint">
                {(trialLeft ?? 0) - count} place{(trialLeft ?? 0) - count === 1 ? '' : 's'} left
                after this
              </p>
            </aside>
          ) : (
            <aside className="store-slip" aria-label="Your quote today">
              <p className="mono-label store-slip-kicker">Your quote, today</p>
              <p className="store-slip-per">
                {pkr(perStudentMinor)} <small>per student today</small>
              </p>
              <hr />
              <div className="store-line">
                <span>
                  Enrolment
                  <small>
                    {count} × {pkr(price.enrollmentMinor)}
                  </small>
                </span>
                <b>{pkr(enrolment)}</b>
              </div>
              <div className="store-line">
                <span>
                  Rest of {price.month}
                  <small>
                    {count} × {pkr(price.monthShareMinor)} · {days}
                  </small>
                </span>
                <b>{pkr(monthShare)}</b>
              </div>
              <p className="hint">{pkr(price.monthlyMinor)} a month, charged by the day.</p>
              <p className="store-sum">
                <span className="mono-label">Estimated total</span>
                <strong>{pkr(count * perStudentMinor)}</strong>
              </p>
            </aside>
          )}
        </div>
      </>
    );
  }

  const earlier = ask[pick] ?? ask[0];
  return (
    <>
      <form onSubmit={onSubmit} className="stack">
        {steps}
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
                <input
                  name={`${k}.name`}
                  required
                  minLength={2}
                  maxLength={100}
                  autoComplete="off"
                />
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
                Student's email (optional)
                <input name={`${k}.semail`} type="email" autoComplete="off" />
                <span className="hint">They confirm it when they first sign in.</span>
              </label>
              <label>
                Student's phone (optional)
                <input name={`${k}.sphone`} type="tel" placeholder="0300 1234567" />
                <span className="hint">They confirm it when they first sign in.</span>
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
                  Without an email, Edura makes the guardian a username. They add and confirm an
                  email when they first sign in.
                </span>
              </label>
              <label>
                Guardian's phone (optional)
                <input name={`${k}.gphone`} type="tel" placeholder="0300 1234567" />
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
          {freeNow ? (
            <p>
              {total} student{total === 1 ? '' : 's'}: <strong>{pkr(0)}</strong> today, free during
              your trial
            </p>
          ) : (
            <p>
              {total} student{total === 1 ? '' : 's'} × {pkr(perStudentMinor)} ={' '}
              <strong>{pkr(total * perStudentMinor)}</strong>
              <span className="hint" title={breakdown}>
                {' '}
                ({breakdown}; final price is worked out when you post)
              </span>
            </p>
          )}
          {error && error.row === undefined && (
            <p role="alert" className="alert">
              {error.text}
            </p>
          )}
          <button type="submit" className="btn" disabled={busy || total === 0}>
            {busy
              ? freeNow
                ? 'Enrolling…'
                : 'Posting…'
              : freeNow
                ? `Enrol ${total} student${total === 1 ? '' : 's'} free`
                : quote
                  ? `Add ${total} to ${quote.label}`
                  : `Post quote for ${total} student${total === 1 ? '' : 's'}`}
          </button>
        </div>
      </form>
      <dialog ref={dialog} className="modal store-merge" aria-labelledby="store-merge-title">
        <div className="modal-head">
          <h2 id="store-merge-title">Have you paid your earlier quote?</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        {earlier && (
          <div className="stack-sm">
            {ask.length > 1 ? (
              <fieldset className="choice">
                <legend>
                  {ask.length} quotes are still waiting for payment. Which one is this about?
                </legend>
                {ask.map((q, i) => (
                  <label key={q.id} className="check">
                    <input
                      type="radio"
                      name="store-merge-quote"
                      checked={i === pick}
                      onChange={() => setPick(i)}
                    />
                    <span>
                      {q.label} · {q.students} student{q.students === 1 ? '' : 's'} ·{' '}
                      {pkr(q.totalMinor)}
                      {q.campus && <small className="muted"> · {q.campus}</small>}
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <p>
                <strong>{earlier.label}</strong> ({earlier.students} student
                {earlier.students === 1 ? '' : 's'}, {pkr(earlier.totalMinor)}) is not approved yet.
              </p>
            )}
            <p className="hint">
              If it is not paid yet, add these {total} student{total === 1 ? '' : 's'} to it: you
              get one quote for {earlier.students + total} students (about{' '}
              {pkr((earlier.students + total) * perStudentMinor)}, priced today) and pay Edura once.
            </p>
            <div className="stack-sm">
              <button type="button" className="btn" disabled={busy} onClick={() => post(earlier)}>
                No, not paid yet: add them to {earlier.label}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => post(null)}
              >
                Yes, it is paid: post a new quote for these {total}
              </button>
              <button
                type="button"
                className="btn ghost small"
                disabled={busy}
                onClick={() => post(null)}
              >
                Keep them as a separate quote anyway
              </button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
