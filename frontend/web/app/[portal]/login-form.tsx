'use client';

import { type FormEvent, useState } from 'react';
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
      className="btn secondary"
      onClick={() => {
        setStep({ kind: 'password' });
        setError(null);
      }}
    >
      Start again
    </button>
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
      <form onSubmit={onSetup} className="form card card-body">
        <h2>Set up your authenticator app</h2>
        <p className="muted">
          This is your first sign-in. In Google Authenticator, Microsoft Authenticator or Authy,
          choose <strong>Enter a setup key</strong> and type this key (time based):
        </p>
        <p>
          <code className="setup-key">{step.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
        </p>
        <p className="muted">
          On your phone you can instead <a href={step.otpauthUri}>open it in the app</a>. From now
          on every sign-in asks for your password, the emailed code and the code from this app.
        </p>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the input comes from codeInput() */}
        <label>
          The 6-digit code your app shows now
          {codeInput('totpCode')}
        </label>
        {alert}
        <div className="row">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Checking…' : 'Finish setup and sign in'}
          </button>
          {restart}
        </div>
      </form>
    );

  if (step.kind === 'codes')
    return (
      <form onSubmit={onCodes} className="form card card-body">
        <p>
          We emailed a 6-digit code to <strong>{step.sentTo}</strong>. It works once, for 10
          minutes.
        </p>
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
        <div className="row">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Checking…' : step.authenticator ? 'Sign in' : 'Continue'}
          </button>
          {restart}
        </div>
      </form>
    );

  return (
    <form onSubmit={onPassword} className="form card card-body">
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {alert}
      <button type="submit" className="btn" disabled={busy}>
        {busy ? 'Sending code…' : 'Continue'}
      </button>
    </form>
  );
}
