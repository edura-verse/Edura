'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { hintProps } from '../../../../../lib/hints';

export function SandboxButtons({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (outcome: 'success' | 'fail') => {
    setBusy(true);
    setError(null);
    const res = await send('POST', `/me/payments/${id}/sandbox`, { outcome });
    setBusy(false);
    if (res.ok) router.refresh();
    else setError(messageFor(res.data.code));
  };
  return (
    <>
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={busy}
          {...hintProps('fees.sandbox.pay')}
          onClick={() => go('success')}
        >
          Pay (test)
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          {...hintProps('fees.sandbox.decline')}
          onClick={() => go('fail')}
        >
          Decline (test)
        </button>
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </>
  );
}
