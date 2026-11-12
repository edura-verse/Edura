'use client';

import { useState } from 'react';
import { signOut } from '../../../lib/client';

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
        if (!(await signOut(true))) setBusy(false);
      }}
    >
      {busy ? 'Signing out…' : 'Sign out of all devices'}
    </button>
  );
}
