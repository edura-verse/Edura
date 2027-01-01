'use client';

import { useRef, useState } from 'react';
import { messageFor } from '../../lib/client';
import { Icon } from '../icons';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

export function Person({ name, sub }: { name: string; sub?: string | null }) {
  return (
    <div className="person">
      <span className="avatar initials" aria-hidden="true">
        {initials(name)}
      </span>
      <div>
        <strong>{name}</strong>
        {sub && <small>{sub}</small>}
      </div>
    </div>
  );
}

const STATUS: Record<string, [string, string]> = {
  active: ['Active', 'ok'],
  pending_payment: ['Pending payment', 'warn'],
  invited: ['Invited', ''],
  suspended: ['Deactivated', 'warn'],
  removed: ['Removed', ''],
};

export function StatusBadge({ status }: { status: string }) {
  const [label, tone] = STATUS[status] ?? [status, ''];
  return <span className={`status ${tone}`}>{label}</span>;
}

export interface CredentialRow {
  label: string;
  value: string;
  secret?: boolean;
}

/** One-time sign-in details to hand to a person. Printable; the password is never shown again. */
export function CredentialsCard({
  title,
  rows,
  note,
}: {
  title: string;
  rows: CredentialRow[];
  note?: string;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard unavailable: the value is visible and selectable */
    }
  };
  return (
    <div className="creds">
      <h3>{title}</h3>
      <dl>
        {rows.map((r) => (
          <div key={r.label}>
            <dt>{r.label}</dt>
            <dd>
              <span className={r.secret ? 'cred-pw' : ''}>{r.value}</span>
              {r.secret && (
                <button
                  type="button"
                  className="btn secondary small no-print"
                  onClick={() => copy(r.value)}
                >
                  {copied === r.value ? 'Copied' : 'Copy'}
                </button>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {note && <p className="muted">{note}</p>}
    </div>
  );
}

export function PrintButton() {
  return (
    <button type="button" className="btn secondary no-print" onClick={() => window.print()}>
      <Icon name="print" size={18} />
      Print
    </button>
  );
}

/** Reset a password: asks first, then shows the new temporary password in a dialog. */
export function ResetPasswordButton({
  membershipId,
  name,
  username,
}: {
  membershipId: string;
  name: string;
  username?: string | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/people/${membershipId}/reset-password`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const body = (await res.json().catch(() => ({}))) as { tempPassword?: string };
      if (res.ok && body.tempPassword) {
        setPassword(body.tempPassword);
        setAsking(false);
        dialog.current?.showModal();
      } else {
        setError('Could not reset the password. Please try again.');
      }
    } catch {
      setError(messageFor('NETWORK'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {asking ? (
        <span className="row">
          <button type="button" className="btn small" onClick={reset} disabled={busy}>
            {busy ? 'Resetting…' : 'Confirm reset'}
          </button>
          <button type="button" className="btn secondary small" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" className="btn secondary small" onClick={() => setAsking(true)}>
          Reset password
        </button>
      )}
      {error && (
        <span role="alert" className="alert">
          {error}
        </span>
      )}
      <dialog ref={dialog} className="modal" onClose={() => setPassword(null)}>
        {password && (
          <>
            <CredentialsCard
              title={`New password for ${name}`}
              rows={[
                ...(username ? [{ label: 'Username', value: username }] : []),
                { label: 'Temporary password', value: password, secret: true },
              ]}
              note="Shown once. They must change it the next time they sign in."
            />
            <div className="row">
              <PrintButton />
              <button type="button" className="btn" onClick={() => dialog.current?.close()}>
                Done
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

/**
 * At organization level a new person must be placed in a campus (inside a campus it is implied,
 * so nothing is shown). The backend checks the choice against the campuses you may use.
 */
