'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

export function StartButton({ quizId, resume }: { quizId: string; resume: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const { ok, data } = await send('POST', `/quizzes/mine/${quizId}/start`);
          if (ok && typeof data.attemptId === 'string') {
            router.push(`/quizzes/attempt/${data.attemptId}`);
            return;
          }
          setBusy(false);
          setErr(messageFor(data.code));
        }}
      >
        {busy ? 'Starting…' : resume ? 'Continue quiz' : 'Start quiz'}
      </button>
      {err && (
        <span role="alert" className="alert inline-alert">
          {err}
        </span>
      )}
    </>
  );
}
