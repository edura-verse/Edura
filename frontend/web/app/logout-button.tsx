'use client';

import { signOut } from '../lib/client';
import { Icon } from './icons';

export function LogoutButton() {
  return (
    <button type="button" className="btn ghost" onClick={() => signOut()}>
      <Icon name="logout" size={18} />
      Sign out
    </button>
  );
}
