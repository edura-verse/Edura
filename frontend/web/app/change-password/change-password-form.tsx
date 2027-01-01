'use client';

import { type FormEvent, useState } from 'react';
import { messageFor } from '../../lib/client';
import { PasswordInput } from '../password-input';

const MESSAGES: Record<string, string> = {
  AUTH_CURRENT_PASSWORD_INCORRECT: 'The current password is not correct.',
  RATE_LIMITED: 'Too many attempts. Please wait a few minutes and try again.',
  VALIDATION_FAILED: 'The new password must be at least 10 characters.',
};

/** `voluntary`: a signed-in person changing their own password from My account. */
export function ChangePasswordForm({ voluntary = false }: { voluntary?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const current = String(f.get('current') ?? '');
    const next = String(f.get('next') ?? '');
    if (next !== String(f.get('confirm') ?? '')) {
      setError('The two new passwords do not match.');
      return;
    }
    if (next === current) {
      setError(
        voluntary
          ? 'Choose a password different from the current one.'
          : 'Choose a password different from the temporary one.',
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      if (res.ok) {
        // A full page load: the server can then take them to their organization's own address.
        window.location.assign(voluntary ? '/account' : '/dashboard');
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      setError(MESSAGES[body.code ?? ''] ?? 'Could not change the password. Please try again.');
    } catch {
      setError(messageFor('NETWORK'));
    } finally {
      setBusy(false);
    }
  }

  return (
    // method="post": a submit before the script loads must never put a password in the address.
    <form method="post" onSubmit={onSubmit} className="form">
      <label>
        {voluntary ? 'Current password' : 'Temporary password'}
        <PasswordInput name="current" autoComplete="current-password" required />
      </label>
      <label>
        New password
        <PasswordInput
          name="next"
          autoComplete="new-password"
          minLength={10}
          maxLength={256}
          required
        />
        <span className="hint">At least 10 characters. A few random words work well.</span>
      </label>
      <label>
        Confirm new password
        <PasswordInput name="confirm" autoComplete="new-password" minLength={10} required />
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn" disabled={busy}>
        {busy ? 'Saving…' : 'Save new password'}
      </button>
    </form>
  );
}
