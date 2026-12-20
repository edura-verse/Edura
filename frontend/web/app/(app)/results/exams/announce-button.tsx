'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

/** Announces a saved date sheet: students, guardians and teachers are told at once. */
export function AnnounceButton({ batchId, name }: { batchId: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setMsg(null);
    const r = await send('POST', `/results/exams/batch/${batchId}/announce`, {
      students: true,
      guardians: true,
      teachers: true,
      sms: false,
    });
    setBusy(false);
    if (r.ok) router.push(`/results/exams?announced=${encodeURIComponent(name)}`);
    else setMsg(messageFor(r.data.code));
  }
  return (
    <>
      <button className="btn" type="button" disabled={busy} onClick={go}>
        {busy ? 'Announcing…' : 'Announce'}
      </button>
      {msg && (
        <span role="alert" className="alert">
          {msg}
        </span>
      )}
    </>
  );
}
