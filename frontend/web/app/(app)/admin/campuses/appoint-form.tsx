'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { CredentialsCard } from '../../people-ui';

const MESSAGES: Record<string, string> = {
  VALIDATION_FAILED:
    'Choose an active staff member (not the owner), or enter a full name, and a valid email if you give one.',
};

/** Appoint a vice administrator: an existing staff member, or a new account for this campus. */
export function AppointForm({
  campusId,
  campusName,
  candidates,
  code,
}: {
  campusId: string;
  campusName: string;
  /** The organization code, given with a username. */
  code: string;
  candidates: { userId: string; name: string; email: string | null }[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<'existing' | 'new'>(candidates.length ? 'existing' : 'new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    name: string;
    email: string;
    username: string | null;
    password: string;
  } | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    const body =
      mode === 'existing'
        ? { userId: String(f.get('userId') ?? '') }
        : { name, email: String(f.get('email') ?? '').trim() || undefined };
    const res = await send('POST', `/campuses/${campusId}/administrators`, body);
    setBusy(false);
    if (!res.ok) return setError(messageFor(res.data.code, MESSAGES));
    if (mode === 'new' && typeof res.data.tempPassword === 'string') {
      setCreated({
        name,
        email: String(res.data.email ?? ''),
        username: typeof res.data.username === 'string' ? res.data.username : null,
        password: res.data.tempPassword,
      });
    }
    router.refresh();
  }

  if (created) {
    return (
      <div className="stack-sm">
        <CredentialsCard
          title={`${created.name}, vice administrator of ${campusName}`}
          rows={[
            ...(created.username
              ? [
                  { label: 'Organization code', value: code },
                  { label: 'Username', value: created.username },
                ]
              : [{ label: 'Sign in with email', value: created.email }]),
            { label: 'Temporary password', value: created.password, secret: true },
          ]}
          note="Give these to them. The password is shown only now, and they must change it the first time they sign in."
        />
        <button type="button" className="btn small secondary" onClick={() => setCreated(null)}>
          Done
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="form">
      <fieldset className="row">
        <legend>Appoint a vice administrator</legend>
        {candidates.length > 0 && (
          <label>
            <input
              type="radio"
              name="mode"
              checked={mode === 'existing'}
              onChange={() => setMode('existing')}
            />{' '}
            Existing staff member
          </label>
        )}
        <label>
          <input
            type="radio"
            name="mode"
            checked={mode === 'new'}
            onChange={() => setMode('new')}
          />{' '}
          New account
        </label>
      </fieldset>
      {mode === 'existing' ? (
        <label>
          Staff member
          <select name="userId" required>
            {candidates.map((c) => (
              <option key={c.userId} value={c.userId}>
                {c.name}
                {c.email ? ` (${c.email})` : ''}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            Full name
            <input name="name" autoComplete="off" minLength={2} maxLength={100} required />
          </label>
          <label>
            Email (optional)
            <input name="email" type="email" autoComplete="off" />
            <span className="hint">
              They sign in with it and confirm it. Without one, Edura makes them a username.
            </span>
          </label>
        </>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn small" disabled={busy}>
          {busy ? 'Appointing…' : 'Appoint'}
        </button>
      </div>
    </form>
  );
}
