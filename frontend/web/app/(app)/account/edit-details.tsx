'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../lib/client';
import { PasswordInput } from '../../password-input';

const OWN = {
  AUTH_EMAIL_CODE_INCORRECT: 'That code is not right or has expired. Send a new one.',
};
const LABELS = { displayName: 'Name', email: 'New email', password: 'Password', code: 'Code' };

/** The Super Admin and administrators correcting their own name and sign-in email (Figma O57). */
export function EditDetails({ name, email }: { name: string; email: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // The address a code was sent to; the second step shows while this is set.
  const [pending, setPending] = useState<string | null>(null);

  async function call(method: 'POST' | 'PATCH', path: string, body: object) {
    setBusy(true);
    setMsg(null);
    const res = await send(method, path, body);
    setBusy(false);
    if (!res.ok)
      setMsg({ ok: false, text: fieldProblems(res.data, LABELS) ?? messageFor(res.data, OWN) });
    return res.ok;
  }

  async function rename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const displayName = String(new FormData(e.currentTarget).get('displayName') ?? '').trim();
    if (await call('PATCH', '/auth/account', { displayName })) {
      setMsg({ ok: true, text: 'Name saved.' });
      router.refresh();
    }
  }

  async function sendCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const address = String(f.get('email') ?? '')
      .trim()
      .toLowerCase();
    const password = String(f.get('password') ?? '');
    if (await call('POST', '/auth/account/email/send', { email: address, password }))
      setPending(address);
  }

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').replace(/\s/g, '');
    if (await call('POST', '/auth/account/email/confirm', { email: pending, code })) {
      setPending(null);
      setMsg({ ok: true, text: 'Email changed. Use it the next time you sign in.' });
      router.refresh();
    }
  }

  return (
    <div className="stack-sm account-edit">
      <h3>Your details</h3>
      <form className="form" onSubmit={rename}>
        <label>
          Name
          <input name="displayName" defaultValue={name} required minLength={2} maxLength={100} />
        </label>
        <div className="row">
          <button type="submit" className="btn small" disabled={busy}>
            Save name
          </button>
        </div>
      </form>
      {pending ? (
        <form className="form" onSubmit={confirm} key="confirm">
          <p>We sent a 6-digit code to {pending}.</p>
          <label>
            Code
            <input name="code" inputMode="numeric" autoComplete="one-time-code" required />
          </label>
          <div className="row">
            <button type="submit" className="btn small" disabled={busy}>
              Change my email
            </button>
            <button type="button" className="link" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <form className="form" onSubmit={sendCode} key="send">
          <label>
            New email
            <input name="email" type="email" required maxLength={254} placeholder={email ?? ''} />
          </label>
          <label>
            Your password
            <PasswordInput name="password" autoComplete="current-password" required />
          </label>
          <div className="row">
            <button type="submit" className="btn small secondary" disabled={busy}>
              {busy ? 'Sending…' : 'Send code'}
            </button>
          </div>
        </form>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
