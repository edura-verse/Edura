'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { PasswordInput } from '../password-input';
import { PlanCards, type PlanView } from '../plan-cards';

type Step = 1 | 2 | 3;
const STEPS = ['Choose a plan', 'Organization details', 'Create your login'] as const;

// Clients branch on the stable error `code`, never on message text (docs/api-errors.md).
// Each message also names the step to go back to.
const MESSAGES: Record<string, [string, Step]> = {
  SIGNUP_UNAVAILABLE: [
    'That email or school code cannot be used. Try another school code, or sign in if you already have an Edura account.',
    3,
  ],
  PLAN_STUDENT_LIMIT: ['That plan has room for fewer students. Choose a bigger plan.', 1],
  PLAN_TEACHER_LIMIT: ['That plan has room for fewer teachers. Choose a bigger plan.', 1],
  RATE_LIMITED: ['Too many attempts. Please wait a while and try again.', 3],
  ORIGIN_NOT_ALLOWED: ['This page is not allowed to sign up. Reload and try again.', 3],
};

// Which field failed validation (path from the API) -> a plain-language message and its step.
const FIELD_MESSAGES: Record<string, [string, Step]> = {
  organizationName: ['Please enter your organization’s name.', 2],
  schoolCode: [
    'The school code must be 3 to 40 letters, numbers or hyphens, and cannot be a reserved word.',
    2,
  ],
  address: ['Please enter your organization’s full address.', 2],
  city: ['Please enter your city.', 2],
  phone: ['Please enter a Pakistani mobile number, like 0300 1234567.', 2],
  contactEmail: ['Please enter a valid email for your organization.', 2],
  students: ['Please enter how many students you have (0 or more).', 2],
  teachers: ['Please enter how many teachers you have (0 or more).', 2],
  adminName: ['Please enter your name.', 3],
  email: ['Please enter a valid email address.', 3],
  password: ['Your password must be at least 10 characters and different from your email.', 3],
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

/**
 * Registration in three steps: plan, organization details, login (owner request 2026-12-09).
 * One form, sent only at the last step, so leaving half-way never leaves a half-made organization.
 * Hidden steps stay in the page, so Back keeps what was typed.
 */
export function SignupForm({ plans, plan }: { plans: PlanView[]; plan?: string }) {
  const router = useRouter();
  const preset = plans.find((p) => p.key === plan);
  const [planKey, setPlanKey] = useState(preset?.key ?? '');
  // A plan already chosen on the pricing page skips step 1 (it can still be changed).
  const [step, setStep] = useState<Step>(preset || plans.length === 0 ? 2 : 1);
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const details = useRef<HTMLFieldSetElement>(null);
  const chosen = plans.find((p) => p.key === planKey);

  const go = (s: Step) => {
    setError(null);
    setStep(s);
    window.scrollTo({ top: 0 });
  };

  /** Step 2 -> 3 only when every field of step 2 passes the browser's own checks. */
  function next() {
    for (const f of details.current?.querySelectorAll<HTMLInputElement>(
      'input, select, textarea',
    ) ?? []) {
      if (!f.checkValidity()) {
        f.reportValidity();
        return;
      }
    }
    go(3);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step !== 3) return next(); // Enter on step 2 means Next, never "create"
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
          address: text('address'),
          city: text('city'),
          phone: text('phone'),
          contactEmail: text('contactEmail'),
          adminName: text('adminName'),
          email: text('email'),
          password: text('password'),
          planKey: planKey || undefined,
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
      const [message, back] = MESSAGES[body.code ?? ''] ??
        FIELD_MESSAGES[field ?? ''] ?? [
          'Sign-up failed. Please check the details and try again.',
          3,
        ];
      setStep(plans.length === 0 && back === 1 ? 2 : back);
      setError(message);
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const alert = error ? (
    <p role="alert" className="alert">
      {error}
    </p>
  ) : null;

  return (
    <>
      <p className="center muted" aria-live="polite">
        Step {step} of 3: <strong>{STEPS[step - 1]}</strong>
      </p>

      {step === 1 && (
        <>
          {alert}
          <PlanCards
            plans={plans}
            current={planKey}
            action={(p) => (
              <button
                type="button"
                className={p.key === planKey ? 'btn' : 'btn secondary'}
                onClick={() => {
                  setPlanKey(p.key);
                  go(2);
                }}
              >
                Choose {p.name}
              </button>
            )}
          />
          <p className="center muted">
            Free stays free while you have up to 50 students and 5 teachers. Other plans start with
            a 14-day free trial on Basic; if you pick a bigger plan, Edura moves you to it once your
            payment is confirmed.
          </p>
        </>
      )}

      {/* method="post": a submit before the script loads must never put a password in the address. */}
      <form
        method="post"
        onSubmit={onSubmit}
        className="form card card-body narrow signup-steps"
        hidden={step === 1}
      >
        <fieldset ref={details} hidden={step !== 2}>
          <h2>Your organization</h2>
          {chosen && (
            <p className="muted">
              Plan: <strong>{chosen.name}</strong>{' '}
              <button type="button" className="link-button" onClick={() => go(1)}>
                Change plan
              </button>
            </p>
          )}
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
          <label>
            Address
            <textarea
              name="address"
              autoComplete="street-address"
              placeholder="Building, street and area"
              minLength={5}
              maxLength={500}
              rows={2}
              required
            />
          </label>
          <div className="grid-2">
            <label>
              City
              <input
                name="city"
                autoComplete="address-level2"
                placeholder="e.g. Lahore"
                minLength={2}
                maxLength={100}
                required
              />
            </label>
            <label>
              Phone (mobile)
              <input
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder="0300 1234567"
                pattern="\s*(\+92|0092|92|0)[\s\-]*3[\d\s\-]{9,13}\s*"
                required
              />
            </label>
          </div>
          <label>
            Organization email
            <input
              name="contactEmail"
              type="email"
              autoComplete="email"
              placeholder="office@school.edu.pk"
              maxLength={254}
              required
            />
            <span className="hint">
              Where Edura and families can reach your office. It can be the same as your own.
            </span>
          </label>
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
          {step === 2 && alert}
          <div className="signup-nav">
            {plans.length > 0 && (
              <button type="button" className="btn secondary" onClick={() => go(1)}>
                Back
              </button>
            )}
            <button type="button" className="btn" onClick={next}>
              Next
            </button>
          </div>
        </fieldset>

        <fieldset hidden={step !== 3}>
          <h2>Your login</h2>
          <p className="muted">
            You will be the organization’s Owner (Super Admin) and can add everyone else.
          </p>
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
          {step === 3 && alert}
          <div className="signup-nav">
            <button type="button" className="btn secondary" onClick={() => go(2)}>
              Back
            </button>
            <button type="submit" className="btn" disabled={busy}>
              {busy ? 'Creating your account…' : 'Create organization'}
            </button>
          </div>
        </fieldset>
      </form>
      <p className="center muted">
        You will be asked to turn on two-step verification next. Already registered?{' '}
        <a href="/login">Sign in</a>
      </p>
    </>
  );
}
