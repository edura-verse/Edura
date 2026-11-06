'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

interface Cand {
  userId: string;
  name: string;
  rollNo: string | null;
  attendancePercent: number | null;
}

/** Each student needs an explicit decision. Anyone left on "Decide later" stays exactly where they are. */
export function PromotionForm({
  fromSessionId,
  toSessionId,
  fromClassId,
  candidates,
  classes,
}: {
  fromSessionId: string;
  toSessionId: string;
  fromClassId: string;
  candidates: Cand[];
  classes: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [target, setTarget] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const decided = candidates.filter((c) => choice[c.userId]);
  const needsTarget = decided.some(
    (c) => choice[c.userId] === 'promoted' || choice[c.userId] === 'transferred',
  );

  async function apply() {
    setBusy(true);
    setMsg(null);
    const r = await send('POST', '/promotions', {
      fromSessionId,
      toSessionId,
      fromClassId,
      decisions: decided.map((c) => ({
        studentUserId: c.userId,
        action: choice[c.userId],
        ...(target ? { toClassId: target } : {}),
      })),
    });
    setBusy(false);
    if (r.ok) {
      setMsg({
        ok: true,
        t: `Applied: ${Object.entries(r.data)
          .map(([k, v]) => `${v} ${k}`)
          .join(', ')}.`,
      });
      setChoice({});
      router.refresh();
    } else setMsg({ ok: false, t: messageFor(r.data.code) });
  }
  const setAll = (v: string) => setChoice(Object.fromEntries(candidates.map((c) => [c.userId, v])));

  return (
    <section className="card">
      <div className="toolbar">
        <span className="muted">
          {decided.length} of {candidates.length} decided
        </span>
        <span className="row">
          <button type="button" className="btn small secondary" onClick={() => setAll('promoted')}>
            Promote all
          </button>
          <button type="button" className="btn small secondary" onClick={() => setAll('')}>
            Clear
          </button>
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Roll</th>
              <th>Student</th>
              <th>Attendance</th>
              <th>Decision</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => (
              <tr key={c.userId}>
                <td>{c.rollNo ?? '—'}</td>
                <td>{c.name}</td>
                <td>{c.attendancePercent === null ? '—' : `${c.attendancePercent}%`}</td>
                <td>
                  <select
                    aria-label={`Decision for ${c.name}`}
                    value={choice[c.userId] ?? ''}
                    onChange={(e) => setChoice({ ...choice, [c.userId]: e.target.value })}
                  >
                    <option value="">Decide later</option>
                    <option value="promoted">Promote to next class</option>
                    <option value="repeated">Repeat this class</option>
                    <option value="transferred">Transfer to another class (same session)</option>
                    <option value="left">Leaves the institution</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card-body form">
        {needsTarget && (
          <label>
            Target class for promoted / transferred students
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Choose…</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
            {msg.t}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={busy || decided.length === 0 || (needsTarget && !target)}
            onClick={apply}
          >
            Apply {decided.length} decision{decided.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </section>
  );
}
