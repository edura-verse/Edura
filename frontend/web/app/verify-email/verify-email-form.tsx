'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';

const MESSAGES: Record<string, string> = {
  AUTH_EMAIL_CODE_INCORRECT:
    'That code is wrong or has expired. Check the email or send a new code.',
  RATE_LIMITED: 'Too many codes for now. Please wait and try again later.',
  EMAIL_NOT_SENT: 'The email could not be sent. Try again in a few minutes.',
  EMAIL_NOT_CONFIGURED: 'Email is not set up yet. Ask your organization for help.',
  VALIDATION_FAILED: 'Check the email address (and that the code has 6 digits).',
};

export function VerifyEmailForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function post(path: 'send' | 'confirm', body: object) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/auth/contact-email/${path}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) return true;
      const b = (await res.json().catch(() => ({}))) as { code?: string };
      setError(MESSAGES[b.code ?? ''] ?? 'Something went wrong. Please try again.');
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
    return false;
  }

  async function sendCode(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    const to = sentTo ?? email.trim().toLowerCase();
    if (await post('send', { email: to })) {
      if (sentTo) setNotice('A new code is on its way.');
      setSentTo(to);
    }
  }

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
    if (await post('confirm', { email: sentTo, code })) {
      router.replace('/dashboard');
      router.refresh();
    }
  }

  return sentTo ? (
    <form method="post" onSubmit={confirm} className="form">
      <p>
        We sent a code to <b>{sentTo}</b>. It works for 10 minutes. No email? Check spam, or send it
        again (up to 3 codes an hour).
      </p>
      <label>
        6-digit code
        <input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
        />
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="status ok">
          {notice}
        </p>
      )}
      <button type="submit" className="btn primary" disabled={busy}>
        Confirm
      </button>
      <button type="button" className="btn" disabled={busy} onClick={() => void sendCode()}>
        Send again
      </button>
      <button type="button" className="btn ghost" disabled={busy} onClick={() => setSentTo(null)}>
        Use another email
      </button>
    </form>
  ) : (
    <form method="post" onSubmit={sendCode} className="form">
      <label>
        Email
        <input
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn primary" disabled={busy}>
        Send code
      </button>
    </form>
  );
}
