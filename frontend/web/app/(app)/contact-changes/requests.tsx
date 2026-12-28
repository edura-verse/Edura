'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

export interface ChangeRequest {
  id: string;
  name: string;
  roles: string | null;
  field: 'email' | 'phone';
  current: string | null;
  requested: string;
}

const MESSAGES = {
  PEOPLE_EMAIL_IN_USE: 'That email address already belongs to another account.',
  PEOPLE_ACCOUNT_SHARED:
    'This person also belongs to another institute, so their sign-in email cannot be changed here.',
  RESOURCE_NOT_FOUND: 'This request has already been decided.',
  VALIDATION_FAILED: 'Check the new email or number.',
};

/** One request: what is there now, the new value (which may be corrected), approve or decline. */
function Request({ row }: { row: ChangeRequest }) {
  const router = useRouter();
  const [value, setValue] = useState(row.requested);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(what: 'approve' | 'reject') {
    setBusy(true);
    setError(null);
    const res = await send(
      'POST',
      `/people/contact-changes/${row.id}/${what}`,
      what === 'approve' ? { value: value.trim() } : {},
    );
    setBusy(false);
    if (!res.ok) return setError(messageFor(res.data, MESSAGES));
    router.refresh();
  }

  function approve(e: FormEvent) {
    e.preventDefault();
    void decide('approve');
  }

  return (
    <li className="card card-body">
      <h2>{row.roles ? `${row.name} · ${row.roles}` : row.name}</h2>
      <p className="muted">Now: {row.current ?? 'nothing'}</p>
      <form className="form" onSubmit={approve}>
        <label>
          {row.field === 'email' ? 'New email' : 'New number'}
          <input
            type={row.field === 'email' ? 'email' : 'tel'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
          />
        </label>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="submit" className="btn" disabled={busy}>
            Approve
          </button>
          <button
            type="button"
            className="btn secondary danger-text"
            disabled={busy}
            onClick={() => decide('reject')}
          >
            Decline
          </button>
        </div>
      </form>
    </li>
  );
}

export function Requests({ rows }: { rows: ChangeRequest[] }) {
  if (!rows.length) return <p className="muted">Nobody is waiting for a change.</p>;
  return (
    <ul className="stack contact-requests">
      {rows.map((r) => (
        <Request key={r.id} row={r} />
      ))}
    </ul>
  );
}
