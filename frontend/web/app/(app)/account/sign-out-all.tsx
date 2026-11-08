'use client';

import { useState } from 'react';

/** Ends every session of this account, on every device, then returns to the sign-in page. */
export function SignOutAll() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn secondary danger-text"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await fetch('/api/auth/logout-all', { method: 'POST', credentials: 'same-origin' });
        window.location.assign('/login');
      }}
    >
      {busy ? 'Signing out…' : 'Sign out of all devices'}
    </button>
  );
}
