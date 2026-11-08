'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';

const MESSAGES: Record<string, string> = {
  ACADEMICS_ROLL_NO_TAKEN: 'Another student in this class has that roll no.',
};

/** A roll no. the administrator can correct in place; saves only when it was changed. */
export function RollNoEdit({
  classId,
  userId,
  value,
  name,
}: {
  classId: string;
  userId: string;
  value: string | null;
  name: string;
}) {
  const router = useRouter();
  const [text, setText] = useState(value ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = text.trim() !== (value ?? '');

  async function save() {
    setBusy(true);
    setMsg(null);
    const r = await send('PATCH', `/academics/classes/${classId}/students/${userId}`, {
      rollNo: text.trim() === '' ? null : text.trim(),
    });
    setBusy(false);
    if (r.ok) router.refresh();
    else setMsg((r.data.code && MESSAGES[r.data.code]) || messageFor(r.data.code));
  }

  return (
    <span className="roll-edit">
      <input
        aria-label={`Roll no. for ${name}`}
        value={text}
        maxLength={20}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && dirty) save();
        }}
      />
      {dirty && (
        <button type="button" className="btn small" disabled={busy} onClick={save}>
          {busy ? '…' : 'Save'}
        </button>
      )}
      {msg && (
        <small role="alert" className="alert">
          {msg}
        </small>
      )}
    </span>
  );
}
