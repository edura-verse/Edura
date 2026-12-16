'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { PasswordInput } from '../password-input';
import { PlanCards, type PlanView, recommendPlan } from '../plan-cards';

type Step = 1 | 2 | 3;
const STEPS = ['Organization details', 'Choose a plan', 'Create your login'] as const;

// Clients branch on the stable error `code`, never on message text (docs/api-errors.md).
// Each message also names the step to go back to.
const MESSAGES: Record<string, [string, Step]> = {
  SIGNUP_UNAVAILABLE: [
    'That email or organization code cannot be used. Try another organization code, or sign in if you already have an Edura account.',
    3,
  ],
  PLAN_STUDENT_LIMIT: ['That plan has room for fewer students. Choose a bigger plan.', 2],
  PLAN_TEACHER_LIMIT: ['That plan has room for fewer teachers. Choose a bigger plan.', 2],
  RATE_LIMITED: ['Too many attempts. Please wait a while and try again.', 3],
  ORIGIN_NOT_ALLOWED: ['This page is not allowed to sign up. Reload and try again.', 3],
};

// Which field failed validation (path from the API) -> a plain-language message and its step.
const FIELD_MESSAGES: Record<string, [string, Step]> = {
  organizationName: ['Please enter your organization’s name.', 1],
  schoolCode: [
    'The organization code must be 3 to 40 letters, numbers or hyphens, and cannot be a reserved word.',
    1,
  ],
  address: ['Please enter your organization’s full address.', 1],
  city: ['Please enter your city.', 1],
  phone: ['Please enter a Pakistani mobile number, like 0300 1234567.', 1],
  contactEmail: ['Please enter a valid email for your organization.', 1],
  students: ['Please enter how many students you have (0 or more).', 1],
  teachers: ['Please enter how many teachers you have (0 or more).', 1],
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
 * Registration in three steps: organization details, plan, login (owner request 2026-12-09;
 * details first so the plan step can recommend a plan that fits, 2026-12-16).
 * One form, sent only at the last step, so leaving half-way never leaves a half-made organization.
 * Hidden steps stay in the page, so Back keeps what was typed.
 */
export function SignupForm({ plans, plan }: { plans: PlanView[]; plan?: string }) {
  const router = useRouter();
  const preset = plans.find((p) => p.key === plan);
  const [planKey, setPlanKey] = useState(preset?.key ?? '');
  // A plan chosen on the pricing page stays selected; the plan step still shows it, with the recommendation.
  const [step, setStep] = useState<Step>(1);
  const [need, setNeed] = useState({ students: 0, teachers: 0, campuses: 1 });
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const details = useRef<HTMLFieldSetElement>(null);
  const chosen = plans.find((p) => p.key === planKey);
  const recommended = recommendPlan(plans, need);
  const roomFor = (p: PlanView) => recommendPlan([p], need) !== undefined;

  const go = (s: Step) => {
    setError(null);
    setStep(s);
    window.scrollTo({ top: 0 });
  };

  /** Step 1 -> plans only when every field of step 1 passes the browser's own checks. */
  function next() {
    for (const f of details.current?.querySelectorAll<HTMLInputElement>(
      'input, select, textarea',
    ) ?? []) {
      if (!f.checkValidity()) {
        f.reportValidity();
        return;
      }
    }
    const f = new FormData(details.current?.form ?? undefined);
    const n = (k: string) => Number(f.get(k) ?? 0);
    setNeed({ students: n('students'), teachers: n('teachers'), campuses: n('campuses') || 1 });
    go(plans.length ? 2 : 3);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step !== 3) return next(); // Enter on step 1 means Next, never "create"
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
      setStep(plans.length === 0 && back === 2 ? 1 : back);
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

      {step === 2 && (
        <>
          {alert}
          <p className="center">
            For {need.students} students, {need.teachers} teachers and {need.campuses} campus
            {need.campuses === 1 ? '' : 'es'},{' '}
            {recommended ? (
              <>
                we recommend <strong>{recommended.name}</strong>.
              </>
            ) : (
              'no plan has room. Go back to the details and check the numbers.'
            )}
          </p>
          <PlanCards
            plans={plans}
            current={planKey}
            recommended={recommended?.key ?? ''}
            action={(p) =>
              roomFor(p) ? (
                <button
                  type="button"
                  aria-label={`Claim free trial of ${p.name}`}
                  className={p.key === recommended?.key ? 'btn' : 'btn secondary'}
                  onClick={() => {
                    setPlanKey(p.key);
                    go(3);
                  }}
                >
                  Claim free trial
                </button>
              ) : (
                <button type="button" className="btn secondary" disabled>
                  Too small for your numbers
                </button>
              )
            }
          />
          <p className="center muted">
            Every plan starts with a 14-day free trial of that plan. No card is needed to start.
          </p>
          <p className="center">
            <button type="button" className="btn secondary" onClick={() => go(1)}>
              Back to details
            </button>
          </p>
        </>
      )}

      {/* method="post": a submit before the script loads must never put a password in the address. */}
      <form
        method="post"
        onSubmit={onSubmit}
        className="form card card-body narrow signup-steps"
        hidden={step === 2}
      >
        <fieldset ref={details} hidden={step !== 1}>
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
              Expected number of students
              <input name="students" type="number" min={0} max={100000} required />
            </label>
            <label>
              Expected number of teachers
              <input name="teachers" type="number" min={0} max={100000} required />
            </label>
          </div>
          <label>
            Number of campuses (branches)
            <input name="campuses" type="number" min={1} max={1000} defaultValue={1} required />
            <span className="hint">Used only to recommend a plan. Count your main campus too.</span>
          </label>
          <label>
            Organization code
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
          {step === 1 && alert}
          <div className="signup-nav">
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
          {chosen && (
            <p className="muted">
              Plan: <strong>{chosen.name}</strong>{' '}
              <button type="button" className="link-button" onClick={() => go(2)}>
                Change plan
              </button>
            </p>
          )}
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
            <button
              type="button"
              className="btn secondary"
              onClick={() => go(plans.length ? 2 : 1)}
            >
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
