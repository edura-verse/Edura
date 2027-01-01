'use client';

import QRCode from 'qrcode';
import { type FormEvent, useEffect, useState } from 'react';
import { messageFor } from '../../../lib/client';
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

/** A one-page PDF built in the browser (the codes never leave it). Every character here is ASCII. */
function downloadPdf(codes: string[]) {
  const lines = [
    'Edura recovery codes',
    '',
    'Each code works once if you lose your authenticator.',
    'Keep this file somewhere safe and private.',
    '',
    ...codes,
  ];
  const text = lines
    .map((l, i) => `${i ? 'T* ' : ''}(${l.replace(/[\\()]/g, '\\$&')}) Tj`)
    .join('\n');
  const stream = `BT /F1 12 Tf 50 780 Td 18 TL\n${text}\nET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 4 0 R >> >> >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objs.map((o, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.indexOf('xref\n0 ')}\n%%EOF`;
  const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'edura-recovery-codes.pdf';
  a.click();
  URL.revokeObjectURL(url);
}

export function MfaSetup({ enabled, next }: { enabled: boolean; next?: string }) {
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
      setError(messageFor('NETWORK'));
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
            <button type="button" className="btn" onClick={() => downloadPdf(recovery)}>
              Download PDF
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setRecovery(null); // the codes are held in this component, so a refresh alone keeps them on screen
                // A new owner goes on to the branding step; anyone else stays here. A full page
                // load, so the server can take them to their organization's own address.
                window.location.assign(next ?? '/security');
              }}
            >
              Continue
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
