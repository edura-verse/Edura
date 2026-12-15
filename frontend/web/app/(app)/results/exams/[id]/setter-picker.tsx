'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';

/** Chooses the teacher who writes one subject's paper. Locked while the paper is submitted or approved. */
export function SetterPicker({
  endpoint,
  teachers,
  current,
  locked,
}: {
  endpoint: string;
  teachers: { userId: string; name: string }[];
  current: string | null;
  locked: boolean;
}) {
  const router = useRouter();
  const [pick, setPick] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="row">
      <select
        aria-label="Paper setter"
        value={pick}
        disabled={locked || busy}
        onChange={(e) => setPick(e.target.value)}
      >
        <option value="">Choose a teacher</option>
        {teachers.map((t) => (
          <option key={t.userId} value={t.userId}>
            {t.name}
          </option>
        ))}
      </select>
      {!locked && pick && pick !== current && (
        <button
          type="button"
          className="btn small"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const { ok, data } = await send('POST', `${endpoint}/setter`, { teacherUserId: pick });
            setBusy(false);
            if (ok) router.refresh();
            else setError(messageFor(data.code, { PAPER_LOCKED: 'Return the paper first.' }));
          }}
        >
          {current ? 'Change' : 'Assign'}
        </button>
      )}
      {error && <small className="danger-text">{error}</small>}
    </span>
  );
}
