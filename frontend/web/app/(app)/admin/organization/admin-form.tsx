'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { CredentialsCard } from '../../people-ui';

const MESSAGES: Record<string, string> = {
  PEOPLE_EMAIL_IN_USE:
    'That email belongs to an account outside this institute. Use another email address.',
};

/** Appoint an Institute Administrator by name and email (a new account, or a member already there). */
export function InstituteAdminForm({
  instituteId,
  instituteName,
}: {
  instituteId: string;
  instituteName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; email: string; password: string } | null>(
    null,
  );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const form = e.currentTarget;
    const f = new FormData(form);
    const name = String(f.get('name') ?? '').trim();
    const res = await send('POST', `/org/institutes/${instituteId}/admins`, {
      name,
      email: String(f.get('email') ?? '').trim(),
    });
    setBusy(false);
    if (!res.ok) return setError(messageFor(res.data.code, MESSAGES));
    form.reset();
    if (typeof res.data.tempPassword === 'string') {
      setCreated({ name, email: String(res.data.email ?? ''), password: res.data.tempPassword });
    }
    router.refresh();
  }

  if (created) {
    return (
      <div className="stack-sm">
        <CredentialsCard
          title={`${created.name}, administrator of ${instituteName}`}
          rows={[
            { label: 'Sign in with email', value: created.email },
            { label: 'Temporary password', value: created.password, secret: true },
          ]}
          note="Give these to them. The password is shown only now; they must change it and turn on two-step verification the first time they sign in."
        />
        <button type="button" className="btn small secondary" onClick={() => setCreated(null)}>
          Done
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="form">
      <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>
        Appoint an institute administrator
      </h4>
      <label>
        Full name
        <input name="name" autoComplete="off" minLength={2} maxLength={100} required />
      </label>
      <label>
        Email
        <input name="email" type="email" autoComplete="off" required />
        <span className="hint">
          A new email gets a new account with a temporary password. Someone already in this
          institute keeps their account and gains the role.
        </span>
      </label>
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
