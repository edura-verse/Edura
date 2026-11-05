'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

const MESSAGES: Record<string, string> = {
  AUTH_MFA_INVALID_CODE: 'That code is incorrect or already used. Try the next one.',
  AUTH_MFA_ALREADY_ENABLED: 'Two-step verification is already on.',
  RATE_LIMITED: 'Too many attempts. Please wait a few minutes and try again.',
};

async function post(path: string, body?: unknown) {
  const res = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    ...(body
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

export function MfaSetup({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  const fail = (data: Record<string, unknown>) =>
    setError(MESSAGES[String(data.code)] ?? 'Something went wrong. Please try again.');

  const start = () =>
    run(async () => {
      const { ok, data } = await post('mfa/setup');
      if (ok) setSetup(data as { secret: string; otpauthUri: string });
      else fail(data);
    });

  const confirm = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
    return run(async () => {
      const { ok, data } = await post('mfa/confirm', { code });
      if (ok) setRecovery((data as { recoveryCodes: string[] }).recoveryCodes);
      else fail(data);
    });
  };

  if (recovery) {
    return (
      <section className="card">
        <header>
          <h2>Save your recovery codes</h2>
        </header>
        <div className="card-body">
          <p className="muted">
            Each code works once if you lose your authenticator. They will not be shown again.
          </p>
          <ul className="codes">
            {recovery.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="row">
            <button type="button" className="btn" onClick={() => router.refresh()}>
              I have saved them
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (enabled) {
    return (
      <section className="card">
        <div className="card-body">
          <p>
            <span className="status ok">On</span>
          </p>
          <p className="muted">
            Two-step verification is active on this account. You will be asked for a code when you
            sign in.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="card">
      <header>
        <h2>Two-step verification</h2>
      </header>
      <div className="card-body">
        {!setup ? (
          <>
            <p className="muted">
              You will need an authenticator app such as Google Authenticator, Microsoft
              Authenticator or Aegis.
            </p>
            <div className="row">
              <button type="button" className="btn" onClick={start} disabled={busy}>
                {busy ? 'Starting…' : 'Start setup'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>Add this key to your authenticator app, then enter the 6-digit code it shows.</p>
            <div className="secret">{setup.secret}</div>
            <div className="row">
              <a className="btn secondary" href={setup.otpauthUri}>
                Open in authenticator app
              </a>
            </div>
            <form onSubmit={confirm} className="form" style={{ maxWidth: 280 }}>
              <label>
                6-digit code
                <input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  required
                />
              </label>
              <button type="submit" className="btn" disabled={busy}>
                {busy ? 'Checking…' : 'Turn on'}
              </button>
            </form>
          </>
        )}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
