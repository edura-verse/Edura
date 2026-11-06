'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

export function AddStudents({
  courseId,
  candidates,
}: {
  courseId: string;
  candidates: { userId: string; name: string; username: string | null }[];
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  async function add() {
    setBusy(true);
    setError(null);
    const { ok, data } = await send('POST', `/courses/${courseId}/students`, {
      studentUserIds: [...picked],
    });
    setBusy(false);
    if (ok) {
      setPicked(new Set());
      router.refresh();
    } else setError(messageFor(data.code));
  }

  return (
    <section className="card">
      <header>
        <h2>Add students</h2>
      </header>
      {candidates.length === 0 ? (
        <p className="empty-state">
          No active students are waiting. Students appear here once their payment is approved.
        </p>
      ) : (
        <div className="card-body">
          <div className="row">
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setPicked(new Set(candidates.map((c) => c.userId)))}
            >
              Select all
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setPicked(new Set())}
            >
              Clear
            </button>
          </div>
          <ul className="checklist">
            {candidates.map((c) => (
              <li key={c.userId}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={picked.has(c.userId)}
                    onChange={() => toggle(c.userId)}
                  />
                  <span>
                    {c.name} {c.username && <small>@{c.username}</small>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy || picked.size === 0}
              onClick={add}
            >
              {busy ? 'Adding…' : `Add ${picked.size || ''} selected`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
