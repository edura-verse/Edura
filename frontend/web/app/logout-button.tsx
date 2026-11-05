'use client';

import { useRouter } from 'next/navigation';

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn secondary"
      onClick={async () => {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
        router.replace('/login');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
