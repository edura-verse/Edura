'use client';

import { portalSend } from './portal-client';

export function SignOut({ slug }: { slug: string }) {
  return (
    <button
      type="button"
      className="btn secondary"
      style={{ marginLeft: 'auto' }}
      onClick={async () => {
        await portalSend(slug, 'POST', 'auth/logout');
        window.location.assign(`/${slug}`);
      }}
    >
      Sign out
    </button>
  );
}
