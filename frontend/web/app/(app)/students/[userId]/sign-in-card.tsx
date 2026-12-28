'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { ResetPasswordButton } from '../../people-ui';

const OWN = {
  PEOPLE_NO_GUARDIAN_EMAIL:
    'No parent email is on record. Print the details or read them out instead.',
  PEOPLE_ACCOUNT_SHARED:
    'This account is also used at another institute, so it cannot be changed here.',
  AUTHZ_PERMISSION_DENIED: 'You cannot do this for this student.',
};

/** What this student signs in with, and ways to hand it out again. */
export function SignInCard({
  userId,
  membershipId,
  name,
  schoolCode,
  username,
  parentLogin,
}: {
  userId: string;
  membershipId: string;
  name: string;
  schoolCode: string;
  username: string | null;
  parentLogin: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  async function email() {
    if (
      !window.confirm(
        `Email ${name}'s sign-in details to the parent? ${name} gets a new temporary password; the current one stops working.`,
      )
    )
      return;
    setBusy(true);
    setSaid(null);
    const r = await send('POST', `/people/students/${userId}/send-sign-in`, {});
    setBusy(false);
    setSaid(
      r.ok
        ? { ok: true, text: `Sent to ${String(r.data.to)}.` }
        : { ok: false, text: messageFor(r.data.code, OWN) },
    );
  }

  async function saveName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    setBusy(true);
    setSaid(null);
    const r = await send('PATCH', `/people/${userId}/account`, { name: next });
    setBusy(false);
    setSaid(
      r.ok ? { ok: true, text: 'Name saved.' } : { ok: false, text: messageFor(r.data.code, OWN) },
    );
    if (r.ok) router.refresh();
  }

  return (
    <div className="stack-sm">
      <div className="creds">
        <dl>
          {[
            ['Organization code', schoolCode],
            ['Username', username ?? '—'],
            ['Parent signs in with', parentLogin ?? '—'],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="muted">
        Passwords are never stored readably, so “again” means a new temporary password.
      </p>
      <div className="row">
        <ResetPasswordButton membershipId={membershipId} name={name} username={username} />
        <button
          type="button"
          className="btn secondary small"
          disabled={busy}
          onClick={email}
          {...hintProps('students.sign_in.email')}
        >
          Email details to parent
        </button>
      </div>
      <form className="inline-form form" onSubmit={saveName}>
        <label>
          Full name
          <input name="name" defaultValue={name} required minLength={2} maxLength={100} />
        </label>
        <button
          type="submit"
          className="btn secondary"
          disabled={busy}
          {...hintProps('students.sign_in.name')}
        >
          Save name
        </button>
      </form>
      {said && (
        <p role={said.ok ? 'status' : 'alert'} className={said.ok ? 'status ok fit' : 'alert'}>
          {said.text}
        </p>
      )}
    </div>
  );
}
