'use client';

import { useRouter } from 'next/navigation';
import { Icon } from './icons';

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn ghost"
      onClick={async () => {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
        router.replace('/login');
        router.refresh();
      }}
    >
      <Icon name="logout" size={18} />
      Sign out
    </button>
  );
}
