'use client';

import { type FormEvent, useState } from 'react';
import { PasswordInput } from '../password-input';

// Clients branch on the stable error `code`, never on message text (docs/api-errors.md).
const MESSAGES: Record<string, string> = {
  AUTH_INVALID_CREDENTIALS:
    'These details are not correct, or the account is not active yet. Check them and try again.',
  RATE_LIMITED: 'Too many attempts. Please wait a few minutes and try again.',
  AUTH_WRONG_SIGN_IN_DOOR:
    'This account signs in through a different door. Go back and pick the one that matches your role.',
  ORIGIN_NOT_ALLOWED: 'This page is not allowed to sign in. Reload and try again.',
};

/** On a school's own address (<code>.<domain>) the address names the school: no code to type. */
export function LoginForm({
  door,
  school,
  main,
}: {
  door: string;
  school?: { code: string; name: string };
  /** Edura's main address (no https://), for the "sign in there instead" message. */
  main?: string | null;
}) {
  const student = door === 'student';
  const guardian = door === 'guardian';
  // Guardians type an email, or a username their child's organization gave them (spec 2026-12-15 §2.2).
  const [login, setLogin] = useState('');
  const byUsername = student || (guardian && login.trim() !== '' && !login.includes('@'));
  const [needsCode, setNeedsCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const code = String(form.get('code') ?? '').trim();
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(byUsername
            ? {
                school: school?.code ?? String(form.get('school') ?? '').trim(),
                username: String(form.get(student ? 'username' : 'login') ?? '').trim(),
              }
            : {
                email: String(form.get(guardian ? 'login' : 'email') ?? '').trim(),
                ...(school ? { institutionSlug: school.code } : {}),
              }),
          password: String(form.get('password') ?? ''),
          door,
          ...(code ? { code } : {}),
        }),
      });
      if (res.ok) {
        // A page opened while signed out (a meeting link): the proxy kept it; go there once.
        const next = decodeURIComponent(
          /(?:^|; )edura_next=([^;]*)/.exec(document.cookie)?.[1] ?? '',
        );
        // biome-ignore lint/suspicious/noDocumentCookie: clears one cookie; cookieStore is missing in older Safari
        document.cookie = 'edura_next=; path=/; max-age=0';
        // A full page load: the server then moves the person to their organization's address.
        window.location.assign(/^\/[a-z][\w/-]*$/.test(next) ? next : '/dashboard');
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      if (body.code === 'AUTH_MFA_CODE_REQUIRED') {
        setNeedsCode(true);
        setError('Enter the 6-digit code from your authenticator app.');
      } else if (body.code === 'TENANT_NOT_A_MEMBER') {
        // The main address comes from the server (SITE_DOMAIN): this address minus its first word
        // is the organization's own website when it is an own domain.
        setError(
          `This account is not part of ${school?.name ?? 'that organization'}. Sign in at ${main ?? 'the main Edura address'} instead.`,
        );
      } else {
        setError(MESSAGES[body.code ?? ''] ?? 'Sign in failed. Please try again.');
      }
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    // method="post": a submit before the script loads must never put a password in the address.
    <form
      method="post"
      onSubmit={onSubmit}
      // Changing who is signing in starts over: the code box returns only after the server asks again.
      onChange={(e) => {
        if (needsCode && (e.target as Element).getAttribute('name') !== 'code') {
          setNeedsCode(false);
          setError(null);
        }
      }}
      className="form"
    >
      {student ? (
        <>
          {!school && (
            <label>
              Organization code
              <input
                name="school"
                autoComplete="organization"
                placeholder="alpha-school"
                required
              />
            </label>
          )}
          <label>
            Username
            <input name="username" autoComplete="username" required />
          </label>
        </>
      ) : guardian ? (
        <>
          <label>
            Email or username
            <input
              name="login"
              autoComplete="username"
              placeholder="you@example.com or amna.khan.parent"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              required
            />
          </label>
          {byUsername && !school && (
            <label>
              Organization code
              <input
                name="school"
                autoComplete="organization"
                placeholder="alpha-school"
                required
              />
            </label>
          )}
        </>
      ) : (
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
      )}
      <label>
        Password
        <PasswordInput
          name="password"
          autoComplete="current-password"
          placeholder="Your password"
          required
        />
      </label>
      {needsCode && (
        <label>
          One-time code
          <input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            required
          />
        </label>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
