'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';

const OWN = {
  GAMES_LOCKED: 'This is not open yet. Clear the levels before it first.',
  GAMES_NOT_PLAYABLE: 'This game is not ready for this level. Try another game.',
};

/** Starts (or carries on with) a game or the quiz, then opens it. */
export function StartButton({
  path,
  body,
  label,
  title,
  secondary,
}: {
  path: string;
  body?: Record<string, unknown>;
  label: string;
  title?: string;
  secondary?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={secondary ? 'btn secondary game-pick' : 'btn game-pick'}
        title={title}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const { ok, data } = await send('POST', path, body ?? {});
          if (ok && typeof data.id === 'string') return router.push(`/play/game/${data.id}`);
          setBusy(false);
          setErr(messageFor(data.code as string | undefined, OWN));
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
