'use client';

import { useRouter } from 'next/navigation';
import { messageFor, send } from '../../../lib/client';

export function CancelMeeting({ id }: { id: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn small ghost"
      onClick={async () => {
        if (!window.confirm('Cancel this meeting? Invited students are told.')) return;
        const { ok, data } = await send('POST', `/meetings/${id}/cancel`);
        if (ok) router.refresh();
        else window.alert(messageFor(data.code as string | undefined));
      }}
    >
      Cancel
    </button>
  );
}
