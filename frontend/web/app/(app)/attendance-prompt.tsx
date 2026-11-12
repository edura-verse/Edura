'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { messageFor, send } from '../../lib/client';
import { Icon } from '../icons';

/**
 * Asks staff to check in when they open Edura and haven't yet today. Checked on every page load
 * (sign-in, refresh, new tab), not on in-app navigation; "Later" quiets it until the next load.
 * Skipped when today is already recorded as leave.
 */
export function AttendancePrompt() {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/staff-attendance/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((me: { status: string | null; checkIn: string | null } | null) => {
        if (me && !me.checkIn && me.status !== 'leave') dialog.current?.showModal();
      })
      .catch(() => {});
  }, []);

  const checkIn = async () => {
    setBusy(true);
    setError(null);
    const r = await send('POST', '/staff-attendance/check-in');
    setBusy(false);
    if (!r.ok) return setError(messageFor(r.data.code));
    dialog.current?.close();
    router.refresh();
  };

  return (
    <dialog ref={dialog} className="modal mfa-prompt" aria-labelledby="att-prompt-title">
      <span className="mfa-prompt-icon" aria-hidden="true">
        <Icon name="attendance" size={28} />
      </span>
      <h2 id="att-prompt-title">Mark your attendance</h2>
      <p>You haven't checked in today. Check in now so your attendance is recorded.</p>
      {error && (
        <p role="alert" className="mfa-prompt-how">
          {error}
        </p>
      )}
      <div className="mfa-prompt-actions">
        <button type="button" className="btn ghost" onClick={() => dialog.current?.close()}>
          Later
        </button>
        <Link
          className="btn secondary"
          href="/people/staff-attendance"
          onClick={() => dialog.current?.close()}
        >
          View my attendance
        </Link>
        <button type="button" className="btn" disabled={busy} onClick={checkIn}>
          {busy ? 'Checking in…' : 'Check in now'}
        </button>
      </div>
    </dialog>
  );
}
