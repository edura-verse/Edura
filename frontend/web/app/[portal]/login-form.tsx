'use client';

import { type FormEvent, useState } from 'react';
import { portalMessage, portalSend } from './portal-client';

export function LoginForm({ slug }: { slug: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const { ok, data } = await portalSend(slug, 'POST', 'auth/login', {
      email: String(f.get('email') ?? ''),
      password: String(f.get('password') ?? ''),
      code: String(f.get('code') ?? '').replace(/\s/g, ''),
    });
    setBusy(false);
    if (ok) window.location.assign(`/${slug}/quotes`);
    else setError(portalMessage(data.code));
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <label>
        Authenticator code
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
      <button type="submit" className="btn" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
