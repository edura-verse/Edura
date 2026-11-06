'use client';

import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { type FormEvent, useEffect, useState } from 'react';
import { Icon } from '../../icons';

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
  const [qr, setQr] = useState<string | null>(null);

  // The code is drawn in this browser from the setup link: the secret is never sent to any QR service.
  useEffect(() => {
    if (!setup) return;
    let current = true;
    QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 232, errorCorrectionLevel: 'M' })
      .then((url) => current && setQr(url))
      .catch(() => current && setQr(null));
    return () => {
      current = false;
    };
  }, [setup]);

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
        <div className="card-body success">
          <span className="stat-icon green">
            <Icon name="check" />
          </span>
          <div>
            <h2>
              Two-step verification is <span className="status ok">On</span>
            </h2>
            <p className="muted">
              Your account is protected. You will be asked for a code when you sign in.
            </p>
          </div>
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
        <ol className="steps">
          <li className={setup ? 'done' : 'current'}>
            <span>1</span>
            <div>
              <strong>Get an authenticator app</strong>
              <p className="muted">
                Google Authenticator, Microsoft Authenticator or Aegis all work.
              </p>
              {!setup && (
                <button type="button" className="btn" onClick={start} disabled={busy}>
                  {busy ? 'Starting…' : 'Start setup'}
                </button>
              )}
            </div>
          </li>
          <li className={setup ? 'current' : ''}>
            <span>2</span>
            <div>
              <strong>Scan the QR code</strong>
              {setup && (
                <>
                  <p className="muted">
                    Open your authenticator app, choose “Add account”, and scan this code.
                  </p>
                  {qr ? (
                    // biome-ignore lint/performance/noImgElement: a data: URL drawn in this browser, nothing to optimize
                    <img
                      className="qr"
                      src={qr}
                      width={232}
                      height={232}
                      alt="QR code to scan with your authenticator app"
                    />
                  ) : (
                    <div className="qr qr-loading" aria-hidden="true" />
                  )}
                  <details className="manual">
                    <summary>Can’t scan? Enter the key by hand</summary>
                    <div className="secret">{setup.secret}</div>
                    <div className="row">
                      <a className="btn secondary" href={setup.otpauthUri}>
                        Open in authenticator app
                      </a>
                    </div>
                  </details>
                </>
              )}
            </div>
          </li>
          <li className={setup ? 'current' : ''}>
            <span>3</span>
            <div>
              <strong>Enter the 6-digit code</strong>
              {setup && (
                <form onSubmit={confirm} className="form" style={{ maxWidth: 280 }}>
                  <label>
                    Code from your app
                    <input
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="\d{6}"
                      placeholder="123456"
                      required
                    />
                  </label>
                  <button type="submit" className="btn" disabled={busy}>
                    {busy ? 'Checking…' : 'Turn on'}
                  </button>
                </form>
              )}
            </div>
          </li>
        </ol>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
