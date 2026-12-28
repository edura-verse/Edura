'use client';

import { Icon } from '../../icons';
import { portalSend } from '../portal-client';

export function SignOut({ slug }: { slug: string }) {
  return (
    <button
      type="button"
      aria-label="Sign out"
      title="Sign out"
      onClick={async () => {
        await portalSend(slug, 'POST', 'auth/logout');
        window.location.assign(`/${slug}`);
      }}
    >
      <Icon name="logout" size={20} />
    </button>
  );
}
