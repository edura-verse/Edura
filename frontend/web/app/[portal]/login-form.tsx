'use client';

import { type FormEvent, type ReactNode, useState } from 'react';
import { PasswordInput } from '../password-input';
import { Arrow } from '../register-bits';
import { portalMessage, portalSend } from './portal-client';

type Step =
  | { kind: 'password' }
  | { kind: 'codes'; challengeId: string; authenticator: boolean; sentTo: string }
  | { kind: 'setup'; challengeId: string; secret: string; otpauthUri: string };

/**
 * Edura internal sign-in: password → code emailed to you (+ authenticator code once set up).
 * The first sign-in sets up the authenticator app instead.
 */
export function LoginForm({ slug }: { slug: string }) {
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    const r = await portalSend(slug, 'POST', path, body);
    setBusy(false);
    if (!r.ok) setError(portalMessage(r.data.code));
    return r;
  }
  const done = () => window.location.assign(`/${slug}/quotes`);
  const digits = (f: FormData, k: string) => String(f.get(k) ?? '').replace(/\s/g, '');

  async function onPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const r = await call('auth/login', {
      email: String(f.get('email') ?? ''),
      password: String(f.get('password') ?? ''),
    });
    if (r.ok)
      setStep({
        kind: 'codes',
        challengeId: String(r.data.challengeId),
        authenticator: Boolean(r.data.authenticator),
        sentTo: String(r.data.sentTo ?? 'your email'),
      });
  }

  async function onCodes(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step.kind !== 'codes') return;
    const f = new FormData(e.currentTarget);
    const r = await call('auth/verify', {
      challengeId: step.challengeId,
      emailCode: digits(f, 'emailCode'),
      ...(step.authenticator ? { totpCode: digits(f, 'totpCode') } : {}),
    });
    if (!r.ok) return;
    const setup = r.data.setup as { secret: string; otpauthUri: string } | undefined;
    if (setup) setStep({ kind: 'setup', challengeId: step.challengeId, ...setup });
    else done();
  }

  async function onSetup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step.kind !== 'setup') return;
    const r = await call('auth/setup', {
      challengeId: step.challengeId,
      totpCode: digits(new FormData(e.currentTarget), 'totpCode'),
    });
    if (r.ok) done();
  }

  const alert = error && (
    <p role="alert" className="alert">
      {error}
    </p>
  );
  const restart = (
    <button
      type="button"
      className="rg-link"
      onClick={() => {
        setStep({ kind: 'password' });
        setError(null);
      }}
    >
      Start again
    </button>
  );
  const submit = (label: string, waiting: string) => (
    <button type="submit" className="rg-btn" disabled={busy}>
      {busy ? waiting : label}
      <Arrow />
    </button>
  );
  const head = (title: string, text: ReactNode) => (
    <>
      <p className="rg-mono rg-red">§ Internal console</p>
      <h1 className="rg-display-l">{title}</h1>
      <p className="rg-body-m">{text}</p>
    </>
  );
  const codeInput = (name: string) => (
    <input
      name={name}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="\d{6}"
      maxLength={6}
      required
    />
  );

  if (step.kind === 'setup')
    return (
      <>
        {head(
          'Add your authenticator.',
          <>
            This is your first sign-in. In Google Authenticator, Microsoft Authenticator or Authy,
            choose <strong>Enter a setup key</strong> and type this key (time based).
          </>,
        )}
        <form onSubmit={onSetup} className="form">
          <p>
            <code className="setup-key">{step.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
          </p>
          <p className="rg-body-s">
            On your phone you can instead <a href={step.otpauthUri}>open it in the app</a>. From now
            on every sign-in asks for all three.
          </p>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the input comes from codeInput() */}
          <label>
            The 6-digit code your app shows now
            {codeInput('totpCode')}
          </label>
          {alert}
          <div className="rg-auth-actions">
            {submit('Finish setup and sign in', 'Checking…')}
            {restart}
          </div>
        </form>
      </>
    );

  if (step.kind === 'codes')
    return (
      <>
        {head(
          'Check your email.',
          <>
            We emailed a 6-digit code to <strong>{step.sentTo}</strong>. It works once, for 10
            minutes.
          </>,
        )}
        <form onSubmit={onCodes} className="form">
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the input comes from codeInput() */}
          <label>
            Code from the email
            {codeInput('emailCode')}
          </label>
          {step.authenticator && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the input comes from codeInput()
            <label>
              Code from your authenticator app
              {codeInput('totpCode')}
            </label>
          )}
          {alert}
          <div className="rg-auth-actions">
            {submit(step.authenticator ? 'Sign in' : 'Continue', 'Checking…')}
            {restart}
          </div>
        </form>
      </>
    );

  return (
    <>
      {head('Staff sign in.', 'Use your Edura staff email and password. We then email you a code.')}
      {/* method="post": a submit before the script loads must never put a password in the address. */}
      <form method="post" onSubmit={onPassword} className="form">
        <label>
          Email
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password
          <PasswordInput name="password" autoComplete="current-password" required />
        </label>
        {alert}
        <div className="rg-auth-actions">{submit('Continue', 'Sending code…')}</div>
      </form>
      <p className="rg-body-s">
        There is no sign-up. An Edura administrator creates staff accounts.
      </p>
    </>
  );
}
