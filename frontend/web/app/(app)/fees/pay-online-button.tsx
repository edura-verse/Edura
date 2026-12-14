'use client';

import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { hintProps } from '../../../lib/hints';

/** Starts an online payment for the full balance and goes to the provider's page. */
export function PayOnlineButton({ voucherId, sandbox }: { voucherId: string; sandbox: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per page view: a double click makes one payment attempt, not two.
  const [key] = useState(() => crypto.randomUUID());
  return (
    <>
      <button
        type="button"
        className="btn small"
        disabled={busy}
        {...hintProps('fees.pay_online')}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const res = await send('POST', `/me/fees/${voucherId}/pay-online`, {
            idempotencyKey: key,
          });
          if (res.ok && typeof res.data.checkoutUrl === 'string') {
            window.location.assign(res.data.checkoutUrl);
            return;
          }
          setBusy(false);
          setError(messageFor(res.data.code));
        }}
      >
        {busy ? '…' : sandbox ? 'Pay online (test)' : 'Pay online'}
      </button>
      {error && (
        <span role="alert" className="alert inline-alert">
          {error}
        </span>
      )}
    </>
  );
}
