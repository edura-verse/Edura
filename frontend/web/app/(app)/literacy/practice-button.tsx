'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';

export function PracticeButton({
  body,
  label,
  secondary,
}: {
  body: Record<string, unknown>;
  label: string;
  secondary?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={secondary ? 'btn secondary' : 'btn'}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const { ok, data } = await send('POST', '/literacy/sessions', body);
          if (ok && typeof data.id === 'string') return router.push(`/literacy/play/${data.id}`);
          setBusy(false);
          setErr(messageFor(data.code as string | undefined));
        }}
      >
        {busy ? '…' : label}
      </button>
      {err && (
        <span role="alert" className="alert inline-alert">
          {err}
        </span>
      )}
    </>
  );
}
