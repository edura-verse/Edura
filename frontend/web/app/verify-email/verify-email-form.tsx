'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { signOut } from '../../lib/client';
import { digits, liveCode, RESEND_WAIT_S, rememberCode, waitText } from '../../lib/email-code';
import { Arrow, MarginNote } from '../register-bits';

const MESSAGES: Record<string, string> = {
  AUTH_EMAIL_CODE_INCORRECT:
    'That code is wrong or has expired. Check the email or send a new code.',
  EMAIL_NOT_SENT: 'The email could not be sent. Try again in a few minutes.',
  EMAIL_NOT_CONFIGURED: 'Email is not set up yet. Ask your organization for help.',
  VALIDATION_FAILED: 'Check the email address (and that the code has 6 digits).',
};

export function VerifyEmailForm({
  userId,
  canDefer,
  overdue,
}: {
  userId: string;
  canDefer: boolean;
  /** The 7 days are over. */
  overdue: boolean;
}) {
  const router = useRouter();
  const key = `verify:${userId}`;
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Back or a reload: return to the code box while the code still works.
  useEffect(() => {
    const sent = liveCode(key);
    if (!sent) return;
    setSentTo(sent.email);
    setResendIn(Math.max(0, RESEND_WAIT_S - Math.floor((Date.now() - sent.at) / 1000)));
  }, [key]);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  async function post(path: 'send' | 'confirm' | 'later', body?: object) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/auth/contact-email/${path}`, {
        method: 'POST',
        credentials: 'same-origin',
        ...(body
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
      });
      if (res.ok) return true;
      const b = (await res.json().catch(() => ({}))) as { code?: string };
      if (b.code === 'RATE_LIMITED') {
        const wait = Number(res.headers.get('retry-after')) || RESEND_WAIT_S;
        setError(
          path === 'send'
            ? `Too many codes for now. You can ask for another in ${waitText(wait)}.`
            : `Too many tries. Try again in ${waitText(wait)}.`,
        );
      } else setError(MESSAGES[b.code ?? ''] ?? 'Something went wrong. Please try again.');
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
    return false;
  }

  async function sendCode(to: string, again = false) {
    if (!(await post('send', { email: to }))) return;
    if (again) setNotice('A new code is on its way. Only the newest code works.');
    rememberCode(key, { email: to, at: Date.now() });
    setSentTo(to);
    setResendIn(RESEND_WAIT_S);
  }

  const leave = () => {
    router.replace('/dashboard');
    router.refresh();
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!sentTo) return sendCode(email.trim().toLowerCase());
    if (await post('confirm', { email: sentTo, code })) {
      rememberCode(key, null);
      leave();
    }
  }

  async function later() {
    if (await post('later')) leave();
  }

  function changeEmail() {
    rememberCode(key, null);
    setSentTo(null);
    setCode('');
    setError(null);
    setNotice(null);
  }

  return (
    <div className="rg-auth-form">
      {/* Put off already: they came from the portal, so give them the way back (Figma 109:502). */}
      {canDefer || overdue ? (
        <button type="button" className="rg-back" onClick={() => signOut()}>
          ← Sign out
        </button>
      ) : (
        <Link className="rg-back" href="/dashboard">
          ← Back to portal
        </Link>
      )}
      <h1 className="rg-display-l">{sentTo ? 'Enter your code.' : 'Confirm your email.'}</h1>
      <p className="rg-body-m">
        {sentTo ? (
          <>
            We sent it to <b>{sentTo}</b>. It works for 10 minutes. No email? Check spam.
          </>
        ) : overdue ? (
          'Your 7 days are over. Confirm an email address to open your portal again.'
        ) : (
          'We send a 6-digit code to an address you can open. A family can use one address for a parent and every child.'
        )}
      </p>
      <form method="post" onSubmit={submit} className="form">
        {sentTo ? (
          <label key="code">
            6-digit code
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              value={code}
              onChange={(e) => setCode(digits(e.target.value))}
              required
            />
            <span className="hint">You can paste it with spaces.</span>
          </label>
        ) : (
          <label key="email">
            Email
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
        )}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        <div className="rg-auth-actions">
          <button type="submit" className="rg-btn" disabled={busy}>
            {sentTo ? 'Confirm' : 'Send code'}
            <Arrow />
          </button>
          {canDefer && (
            <button type="button" className="rg-link" disabled={busy} onClick={later}>
              Do this later
            </button>
          )}
        </div>
      </form>
      {sentTo ? (
        <p className="rg-body-s">
          <button
            type="button"
            className="rg-plain"
            disabled={busy || resendIn > 0}
            onClick={() => sendCode(sentTo, true)}
          >
            {resendIn > 0 ? `Send a new code (${resendIn}s)` : 'Send a new code'}
          </button>
          {' · '}
          <button type="button" className="rg-plain" onClick={changeEmail}>
            Use another email
          </button>
        </p>
      ) : (
        canDefer && <MarginNote>you can put this off once, for 7 days</MarginNote>
      )}
    </div>
  );
}
