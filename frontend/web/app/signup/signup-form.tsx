'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { messageFor } from '../../lib/client';
import { digits, liveCode, RESEND_WAIT_S, rememberCode, waitText } from '../../lib/email-code';
import { PasswordInput } from '../password-input';
import { PlanCards, type PlanView, recommendPlan, type SizeRange, sizeRanges } from '../plan-cards';
import { Stamp } from '../register-bits';

type Step = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
const STEPS = [
  'Organization details',
  'Students',
  'Teachers',
  'Campuses',
  'Choose a plan',
  'Create your login',
  'Confirm your email',
  'Confirm your number',
] as const;
const PLAN_STEP = 5;
const LOGIN_STEP = 6;
/** Owner 2026-12-16: a code goes to the owner's email before the organization is made. */
const VERIFY_STEP = 7;
/** The WhatsApp code; skipped where the server has no WhatsApp sender. */
const PHONE_STEP = 8;
/** This tab's sign-up code (lib/email-code.ts). */
const CODE_KEY = 'signup';
const PHONE_KEY = 'signup-phone';

type SizeKey = 'students' | 'teachers' | 'campuses';
/** Steps 2-4: one question per page, answered with range cards cut at the plans' limits. */
const SIZE: {
  key: SizeKey;
  step: Step;
  question: string;
  hint?: string;
  min: number;
  limit: (p: PlanView) => number | null;
}[] = [
  {
    key: 'students',
    step: 2,
    question: 'How many students do you have?',
    min: 0,
    limit: (p) => p.maxStudents,
  },
  {
    key: 'teachers',
    step: 3,
    question: 'How many teachers do you have?',
    min: 0,
    limit: (p) => p.maxTeachers,
  },
  {
    key: 'campuses',
    step: 4,
    question: 'How many campuses (branches) do you have?',
    hint: 'Count your main campus too.',
    min: 1,
    limit: (p) => p.maxCampuses,
  },
];

// Clients branch on the stable error `code`, never on message text (docs/api-errors.md).
// Each message also names the step to go back to.
const MESSAGES: Record<string, [string, Step]> = {
  SIGNUP_UNAVAILABLE: [
    'That email or organization code cannot be used. Try another organization code, or sign in if you already have an Edura account.',
    LOGIN_STEP,
  ],
  RATE_LIMITED: ['Too many attempts. Please wait a while and try again.', LOGIN_STEP],
  AUTH_EMAIL_CODE_INCORRECT: [
    'That code is wrong or has expired. Check the email, or press Send a new code.',
    VERIFY_STEP,
  ],
  AUTH_EMAIL_VERIFICATION_REQUIRED: [
    'Please confirm your email: press Create organization to get a code.',
    LOGIN_STEP,
  ],
  EMAIL_NOT_SENT: [
    'We could not send the email. Check the address and try again in a few minutes.',
    LOGIN_STEP,
  ],
  AUTH_PHONE_CODE_INCORRECT: [
    'That code is wrong or has expired. Check WhatsApp, or press Send a new code.',
    PHONE_STEP,
  ],
  AUTH_PHONE_VERIFICATION_REQUIRED: [
    'Please confirm your number: press Create organization to get a code.',
    LOGIN_STEP,
  ],
  WHATSAPP_NOT_SENT: [
    'We could not send the WhatsApp message. Check the number and try again in a few minutes.',
    LOGIN_STEP,
  ],
  WHATSAPP_NUMBER_NOT_FOUND: ['That number is not on WhatsApp. Check it.', LOGIN_STEP],
  ORIGIN_NOT_ALLOWED: ['This page is not allowed to sign up. Reload and try again.', LOGIN_STEP],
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
  students: ['Please choose how many students you have.', 2],
  teachers: ['Please choose how many teachers you have.', 3],
  adminName: ['Please enter your name.', LOGIN_STEP],
  ownerPhone: ['Please enter your WhatsApp number, like 0300 1234567.', LOGIN_STEP],
  email: ['Please enter a valid email address.', LOGIN_STEP],
  password: [
    'Your password must be at least 10 characters and different from your email.',
    LOGIN_STEP,
  ],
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
 * Registration: organization details, then students / teachers / campuses as range cards (one
 * per page), then the plans with the one that fits recommended, then the login (owner requests
 * 2026-12-09 and 2026-12-16).
 * One form, sent only at the last step, so leaving half-way never leaves a half-made organization.
 * Hidden steps stay in the page, so Back keeps what was typed.
 */
export function SignupForm({ plans, plan }: { plans: PlanView[]; plan?: string }) {
  const router = useRouter();
  const preset = plans.find((p) => p.key === plan);
  const [planKey, setPlanKey] = useState(preset?.key ?? '');
  // A plan chosen on the pricing page stays selected; the plan step still shows it, with the recommendation.
  const [step, setStep] = useState<Step>(1);
  const [size, setSize] = useState<Partial<Record<SizeKey, SizeRange>>>({});
  const need = {
    students: size.students?.value ?? 0,
    teachers: size.teachers?.value ?? 0,
    campuses: size.campuses?.value ?? 1,
  };
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The email a code was sent to, and the proof that it was confirmed (good for an hour, so a
  // sign-up that fails for another reason can be retried without a new code).
  const [sentTo, setSentTo] = useState('');
  const [proof, setProof] = useState<{ email: string; value: string } | null>(null);
  // Seconds before another code can be asked for, and the note shown after a new one is sent.
  const [resendIn, setResendIn] = useState(0);
  const [resent, setResent] = useState(false);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);
  // The owner's own WhatsApp number (starts as the organization's) and its confirmed proof.
  const [ownerPhone, setOwnerPhone] = useState('');
  const [phoneEdited, setPhoneEdited] = useState(false);
  const [phoneProof, setPhoneProof] = useState<{ phone: string; value: string } | null>(null);
  const details = useRef<HTMLFieldSetElement>(null);
  const chosen = plans.find((p) => p.key === planKey);
  const recommended = recommendPlan(plans, need);

  const go = (s: Step) => {
    setError(null);
    setStep(s);
    window.scrollTo({ top: 0 });
  };

  /** Step 1 -> the size questions only when every field of step 1 passes the browser's own checks. */
  function next() {
    for (const f of details.current?.querySelectorAll<HTMLInputElement>(
      'input, select, textarea',
    ) ?? []) {
      if (!f.checkValidity()) {
        f.reportValidity();
        return;
      }
    }
    // ponytail: no plans loaded = no ranges to offer; the API still checks the plan.
    go(plans.length ? 2 : LOGIN_STEP);
  }

  const post = (url: string, body: object) =>
    fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  /** Shows the API's error in plain words, on the step where it can be fixed. */
  async function fail(res: Response) {
    const body = (await res.json().catch(() => ({}))) as {
      code?: string;
      detail?: { path?: string }[];
    };
    if (body.code === 'AUTH_EMAIL_VERIFICATION_REQUIRED') {
      setProof(null);
      rememberCode(CODE_KEY, null);
    }
    const field = Array.isArray(body.detail) ? body.detail[0]?.path : undefined;
    const [message, back] = MESSAGES[body.code ?? ''] ??
      FIELD_MESSAGES[field ?? ''] ?? [
        'Sign-up failed. Please check the details and try again.',
        LOGIN_STEP,
      ];
    setStep(plans.length === 0 && back > 1 && back < LOGIN_STEP ? 1 : back);
    const wait = body.code === 'RATE_LIMITED' ? Number(res.headers.get('retry-after')) : 0;
    setError(wait ? `Too many attempts. Please try again in ${waitText(wait)}.` : message);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Enter on step 1 = Next
    if (step !== LOGIN_STEP && step !== VERIFY_STEP && step !== PHONE_STEP) return next();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '');
    const email = text('email').trim().toLowerCase();
    try {
      let emailProof = proof?.email === email ? proof.value : undefined;
      // Came Back, or reloaded, while the code for this address still works: don't send another.
      if (!emailProof && step === LOGIN_STEP && liveCode(CODE_KEY)?.email === email) {
        setSentTo(email);
        setResent(false);
        return go(VERIFY_STEP);
      }
      if (!emailProof && step === LOGIN_STEP) {
        const r = await post('/api/signup/email-code', { email });
        if (!r.ok) return await fail(r);
        // required: false = this server cannot send email, so no code is asked.
        if (((await r.json()) as { required: boolean }).required) {
          rememberCode(CODE_KEY, { email, at: Date.now() });
          setSentTo(email);
          setResent(false);
          setResendIn(RESEND_WAIT_S);
          return go(VERIFY_STEP);
        }
      }
      if (!emailProof && step === VERIFY_STEP) {
        const r = await post('/api/signup/email-code/verify', { email, code: text('emailCode') });
        if (!r.ok) return await fail(r);
        emailProof = ((await r.json()) as { emailProof: string }).emailProof;
        // The code is used up: never reopen the code box for it (the proof covers a retry).
        rememberCode(CODE_KEY, null);
        setProof({ email, value: emailProof });
      }
      const phone = ownerPhone.trim();
      let numberProof = phoneProof?.phone === phone ? phoneProof.value : undefined;
      // Came Back while the code for this number still works: don't send another.
      if (!numberProof && step !== PHONE_STEP && liveCode(PHONE_KEY)?.email === phone) {
        setResent(false);
        return go(PHONE_STEP);
      }
      if (!numberProof && step === PHONE_STEP) {
        const r = await post('/api/signup/phone-code/verify', { phone, code: text('phoneCode') });
        if (!r.ok) return await fail(r);
        numberProof = ((await r.json()) as { phoneProof: string }).phoneProof;
        rememberCode(PHONE_KEY, null);
        setPhoneProof({ phone, value: numberProof });
      } else if (!numberProof) {
        const r = await post('/api/signup/phone-code', { phone });
        if (!r.ok) return await fail(r);
        // required: false = no WhatsApp sender, so no code is asked.
        if (((await r.json()) as { required: boolean }).required) {
          // `email` is just "what the code went to" here (lib/email-code.ts).
          rememberCode(PHONE_KEY, { email: phone, at: Date.now() });
          setResent(false);
          setResendIn(RESEND_WAIT_S);
          return go(PHONE_STEP);
        }
      }
      const res = await post('/api/signup', {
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
        students: need.students,
        teachers: need.teachers,
        emailProof,
        ownerPhone: phone,
        phoneProof: numberProof,
      });
      if (res.ok) {
        rememberCode(CODE_KEY, null);
        // New administrators must turn on two-step verification, so start there.
        router.replace('/security');
        router.refresh();
        return;
      }
      await fail(res);
    } catch {
      setError(messageFor('NETWORK'));
    } finally {
      setBusy(false);
    }
  }

  /** Sends a fresh code to the same address; the old one stops working. Stays on this step. */
  async function resend() {
    setBusy(true);
    setError(null);
    setResent(false);
    try {
      const r =
        step === PHONE_STEP
          ? await post('/api/signup/phone-code', { phone: ownerPhone.trim() })
          : await post('/api/signup/email-code', { email: sentTo });
      if (r.ok) {
        if (step === PHONE_STEP)
          rememberCode(PHONE_KEY, { email: ownerPhone.trim(), at: Date.now() });
        else rememberCode(CODE_KEY, { email: sentTo, at: Date.now() });
        setResent(true);
        setResendIn(RESEND_WAIT_S);
        return;
      }
      const body = (await r.json().catch(() => ({}))) as { code?: string };
      if (body.code === 'RATE_LIMITED') {
        const wait = Number(r.headers.get('retry-after')) || RESEND_WAIT_S;
        setResendIn(wait);
        setError(`Too many codes asked for. You can ask for another in ${waitText(wait)}.`);
      } else {
        const fallback = step === PHONE_STEP ? MESSAGES.WHATSAPP_NOT_SENT : MESSAGES.EMAIL_NOT_SENT;
        setError((MESSAGES[body.code ?? ''] ?? fallback)[0]);
      }
    } catch {
      setError(messageFor('NETWORK'));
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
      <p className="sr-only" aria-live="polite">
        Step {step} of {STEPS.length}: {STEPS[step - 1]}
      </p>
      {/* The steps as register columns (Figma "Sign up · Register direction"). */}
      <ol className="rg-steps" aria-label="Registration steps">
        {STEPS.map((name, i) => (
          <li
            key={name}
            aria-current={step === i + 1 ? 'step' : undefined}
            className={i + 1 < step ? 'done' : undefined}
          >
            <span className="rg-mono">Step {i + 1}</span>
            <span>{name}</span>
          </li>
        ))}
      </ol>

      {SIZE.map(
        (q) =>
          step === q.step && (
            <section key={q.key} className="narrow size-step">
              <h2 className="center">{q.question}</h2>
              {q.hint && <p className="center muted">{q.hint}</p>}
              {alert}
              <div className="size-cards">
                {sizeRanges(plans.map(q.limit), q.min).map((r) => (
                  <button
                    key={r.label}
                    type="button"
                    className={`size-card${size[q.key]?.label === r.label ? ' current' : ''}`}
                    aria-pressed={size[q.key]?.label === r.label}
                    onClick={() => {
                      setSize((s) => ({ ...s, [q.key]: r }));
                      go((q.step + 1) as Step);
                    }}
                  >
                    <strong>{r.label}</strong>{' '}
                    <span className="muted">{r.label === '1' ? 'campus' : q.key}</span>
                  </button>
                ))}
              </div>
              <p className="center">
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => go((q.step - 1) as Step)}
                >
                  Back
                </button>
              </p>
            </section>
          ),
      )}

      {step === PLAN_STEP && (
        <>
          {alert}
          {/* The trial, above the plans (Figma "Sign up · Choose a plan"). */}
          <div className="rg-trial">
            <div>
              <h2>14 days free on every plan</h2>
              <p>No card is needed to start. Pick any plan below.</p>
            </div>
            <Stamp onBoard>Free trial</Stamp>
          </div>
          <p className="center">
            For {size.students?.label.toLowerCase()} students, {size.teachers?.label.toLowerCase()}{' '}
            teachers and {size.campuses?.label.toLowerCase()}{' '}
            {size.campuses?.label === '1' ? 'campus' : 'campuses'},{' '}
            {recommended ? (
              <>
                we recommend <strong>{recommended.name}</strong>.
              </>
            ) : (
              'none of the plans holds that many yet. You can still start a trial of any plan.'
            )}
          </p>
          <PlanCards
            plans={plans}
            current={planKey}
            recommended={recommended?.key ?? ''}
            action={(p) => (
              <button
                type="button"
                aria-label={`Claim free trial of ${p.name}`}
                className={p.key === recommended?.key ? 'btn' : 'btn secondary'}
                onClick={() => {
                  setPlanKey(p.key);
                  go(LOGIN_STEP);
                }}
              >
                Claim free trial
              </button>
            )}
          />
          <p className="center muted">
            A smaller plan works too: add people up to its limits and ask to move up later.
          </p>
          <p className="center">
            <button type="button" className="btn secondary" onClick={() => go(4)}>
              Back
            </button>
          </p>
        </>
      )}

      {/* method="post": a submit before the script loads must never put a password in the address. */}
      <form
        method="post"
        onSubmit={onSubmit}
        className="form card card-body narrow signup-steps"
        hidden={step !== 1 && step !== LOGIN_STEP && step !== VERIFY_STEP && step !== PHONE_STEP}
      >
        <fieldset ref={details} hidden={step !== 1}>
          <h2 data-form="FORM A-1 · REGISTRATION OF AN ORGANIZATION" data-no="0001">
            Your organization
          </h2>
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
          <fieldset className="rg-ticks">
            <legend>TYPE (TICK ONE)</legend>
            {TYPES.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="type"
                  value={value}
                  defaultChecked={value === 'school'}
                  required
                />
                {label}
              </label>
            ))}
          </fieldset>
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
                onChange={(e) => {
                  if (!phoneEdited) setOwnerPhone(e.target.value);
                }}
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
          {step === 1 && alert}
          <div className="signup-nav">
            <button type="button" className="btn" onClick={next}>
              Next
            </button>
          </div>
        </fieldset>

        <fieldset hidden={step !== LOGIN_STEP}>
          <h2 data-form="FORM A-2 · THE OWNER’S LOGIN">Your login</h2>
          <p className="muted">
            You will be the organization’s Owner (Super Admin) and can add everyone else.
          </p>
          {chosen && (
            <p className="muted">
              Plan: <strong>{chosen.name}</strong>{' '}
              <button type="button" className="link-button" onClick={() => go(PLAN_STEP)}>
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
            <span className="hint">We will email you a code to confirm it.</span>
          </label>
          <label>
            Your WhatsApp number
            <input
              name="ownerPhone"
              type="tel"
              autoComplete="tel"
              placeholder="0300 1234567"
              pattern="\s*(\+92|0092|92|0)[\s\-]*3[\d\s\-]{9,13}\s*"
              value={ownerPhone}
              onChange={(e) => {
                setPhoneEdited(true);
                setOwnerPhone(e.target.value);
              }}
              required
            />
            <span className="hint">Your own number. We may send it a code on WhatsApp.</span>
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
          {step === LOGIN_STEP && alert}
          <div className="signup-nav">
            <button
              type="button"
              className="btn secondary"
              onClick={() => go(plans.length ? PLAN_STEP : 1)}
            >
              Back
            </button>
            <button type="submit" className="btn" disabled={busy}>
              {busy ? 'Creating your account…' : 'Create organization'}
            </button>
          </div>
        </fieldset>

        {/* Rendered only on its step, so its required code never blocks the step-6 submit. */}
        {step === VERIFY_STEP && (
          <fieldset>
            <h2 data-form="FORM A-3 · EMAIL CONFIRMATION">Confirm your email</h2>
            <p className="muted">
              We sent a 6-digit code to <strong>{sentTo}</strong>. Enter it to create your
              organization. It works for 10 minutes; if it does not arrive, check your spam folder
              or send a new code.
            </p>
            <label>
              Code
              <input
                name="emailCode"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                onInput={(e) => {
                  e.currentTarget.value = digits(e.currentTarget.value);
                }}
                required
              />
            </label>
            {alert}
            <p className="muted" aria-live="polite">
              {resent && (
                <>
                  A new code is on its way to <strong>{sentTo}</strong>. Only the newest code works.{' '}
                </>
              )}
              <button
                type="button"
                className="link-button"
                onClick={resend}
                disabled={busy || resendIn > 0}
              >
                {resendIn > 0 ? `Send a new code (${resendIn}s)` : 'Send a new code'}
              </button>
            </p>
            <div className="signup-nav">
              <button type="button" className="btn secondary" onClick={() => go(LOGIN_STEP)}>
                Back
              </button>
              <button type="submit" className="btn" disabled={busy}>
                {busy ? 'Creating your account…' : 'Confirm and create'}
              </button>
            </div>
          </fieldset>
        )}

        {step === PHONE_STEP && (
          <fieldset>
            <h2 data-form="FORM A-4 · NUMBER CONFIRMATION">Confirm your number</h2>
            <p className="muted">
              We sent a 6-digit code on WhatsApp to <strong>{ownerPhone.trim()}</strong>. Enter it
              to create your organization. It works for 10 minutes.
            </p>
            <label>
              Code
              <input
                name="phoneCode"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                onInput={(e) => {
                  e.currentTarget.value = digits(e.currentTarget.value);
                }}
                required
              />
            </label>
            {alert}
            <p className="muted" aria-live="polite">
              {resent && <>A new code is on its way. Only the newest code works. </>}
              <button
                type="button"
                className="link-button"
                onClick={resend}
                disabled={busy || resendIn > 0}
              >
                {resendIn > 0 ? `Send a new code (${resendIn}s)` : 'Send a new code'}
              </button>
            </p>
            <div className="signup-nav">
              <button type="button" className="btn secondary" onClick={() => go(LOGIN_STEP)}>
                Back
              </button>
              <button type="submit" className="btn" disabled={busy}>
                {busy ? 'Creating your account…' : 'Create organization'}
              </button>
            </div>
          </fieldset>
        )}
      </form>
      <p className="center muted">
        You will be asked to turn on two-step verification next. Already registered?{' '}
        <a href="/login">Sign in</a>
      </p>
    </>
  );
}
