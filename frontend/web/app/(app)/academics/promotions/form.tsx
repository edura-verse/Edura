'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

interface Cand {
  userId: string;
  name: string;
  rollNo: string | null;
  attendancePercent: number | null;
  /** "Do not promote": at year end the student repeats this level. */
  holdBack: boolean;
}
interface Cls {
  id: string;
  name: string;
  sectionName?: string;
}
type Action = '' | 'promoted' | 'repeated' | 'transferred' | 'left';
interface Choice {
  action: Action;
  toClassId: string;
}

const label = (c: Cls) => (c.sectionName ? `${c.name} · ${c.sectionName}` : c.name);

/**
 * Each student needs an explicit decision. Tick students, pick a decision and a class of the new
 * year, and apply it to the ticked ones; anyone left on "Decide later" stays exactly where they are.
 */
export function PromotionForm({
  fromSessionId,
  toSessionId,
  fromClassId,
  candidates,
  nextClasses,
  sameYearClasses,
}: {
  fromSessionId: string;
  toSessionId: string;
  fromClassId: string;
  candidates: Cand[];
  /** Classes of the year students move into (promote / repeat). */
  nextClasses: Cls[];
  /** Classes of the same year (transfer). */
  sameYearClasses: Cls[];
}) {
  const router = useRouter();
  const [choice, setChoice] = useState<Record<string, Choice>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<Choice>({ action: 'promoted', toClassId: '' });
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<Set<string>>(
    new Set(candidates.filter((c) => c.holdBack).map((c) => c.userId)),
  );

  async function toggleHold(c: Cand) {
    const holdBack = !held.has(c.userId);
    const res = await send('PUT', '/promotions/hold', {
      sessionId: fromSessionId,
      studentUserId: c.userId,
      holdBack,
    });
    if (!res.ok) return setMsg({ ok: false, t: messageFor(res.data.code) });
    setHeld((cur) => {
      const n = new Set(cur);
      if (holdBack) n.add(c.userId);
      else n.delete(c.userId);
      return n;
    });
    setMsg({
      ok: true,
      t: holdBack
        ? `${c.name} will repeat this class at year end.`
        : `${c.name} will be promoted at year end.`,
    });
  }

  const get = (id: string): Choice => choice[id] ?? { action: '', toClassId: '' };
  const set = (id: string, c: Partial<Choice>) =>
    setChoice((cur) => ({ ...cur, [id]: { ...get(id), ...c } }));
  const targets = (a: Action) => (a === 'transferred' ? sameYearClasses : nextClasses);
  const decided = candidates.filter((c) => get(c.userId).action);
  // Promote and transfer need a class; repeat defaults to the same-named class of the new year.
  const missing = decided.filter((c) => {
    const x = get(c.userId);
    return (x.action === 'promoted' || x.action === 'transferred') && !x.toClassId;
  });

  function applyBulk() {
    setChoice((cur) => {
      const next = { ...cur };
      for (const id of ticked) next[id] = { ...bulk };
      return next;
    });
  }

  async function apply() {
    setBusy(true);
    setMsg(null);
    const r = await send('POST', '/promotions', {
      fromSessionId,
      toSessionId,
      fromClassId,
      decisions: decided.map((c) => {
        const x = get(c.userId);
        return {
          studentUserId: c.userId,
          action: x.action,
          ...(x.toClassId && x.action !== 'left' ? { toClassId: x.toClassId } : {}),
        };
      }),
    });
    setBusy(false);
    if (r.ok) {
      setMsg({
        ok: true,
        t: `Applied: ${Object.entries(r.data)
          .filter(([, v]) => Number(v) > 0)
          .map(([k, v]) => `${v} ${k}`)
          .join(', ')}.`,
      });
      setChoice({});
      setTicked(new Set());
      router.refresh();
    } else setMsg({ ok: false, t: messageFor(r.data.code) });
  }

  const allTicked = ticked.size === candidates.length && candidates.length > 0;

  // Nobody left to decide (none enrolled, or every decision was just applied). The component stays
  // mounted through the refresh, so the confirmation of what was just applied stays visible.
  if (candidates.length === 0)
    return (
      <section className="card card-body stack-sm">
        {msg ? (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
            {msg.t} Everyone in this class has now been decided.
          </p>
        ) : (
          <p className="empty-state">No enrolled students in that class for that session.</p>
        )}
      </section>
    );

  return (
    <section className="card">
      <div className="toolbar promo-bulk">
        <span className="muted">
          {ticked.size} ticked · {decided.length} of {candidates.length} decided
        </span>
        <span className="row">
          <select
            aria-label="Decision for ticked students"
            value={bulk.action}
            onChange={(e) => setBulk({ action: e.target.value as Action, toClassId: '' })}
          >
            <option value="promoted">Promote</option>
            <option value="repeated">Repeat the year</option>
            <option value="transferred">Transfer (same year)</option>
            <option value="left">Leaves the institution</option>
          </select>
          {bulk.action !== 'left' && (
            <select
              aria-label="Class for ticked students"
              value={bulk.toClassId}
              onChange={(e) => setBulk({ ...bulk, toClassId: e.target.value })}
            >
              <option value="">
                {bulk.action === 'repeated' ? 'Same class name' : 'Choose class…'}
              </option>
              {targets(bulk.action).map((c) => (
                <option key={c.id} value={c.id}>
                  {label(c)}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn small secondary"
            disabled={ticked.size === 0}
            onClick={applyBulk}
          >
            Set for ticked
          </button>
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Tick every student"
                  checked={allTicked}
                  onChange={() =>
                    setTicked(allTicked ? new Set() : new Set(candidates.map((c) => c.userId)))
                  }
                />
              </th>
              <th>Roll</th>
              <th>Student</th>
              <th>Attendance</th>
              <th title="At year end the student repeats this class instead of moving up">
                Hold back
              </th>
              <th>Decision</th>
              <th>New class</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => {
              const x = get(c.userId);
              return (
                <tr key={c.userId}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Tick ${c.name}`}
                      checked={ticked.has(c.userId)}
                      onChange={() =>
                        setTicked((cur) => {
                          const n = new Set(cur);
                          if (!n.delete(c.userId)) n.add(c.userId);
                          return n;
                        })
                      }
                    />
                  </td>
                  <td>{c.rollNo ?? '—'}</td>
                  <td>{c.name}</td>
                  <td>{c.attendancePercent === null ? '—' : `${c.attendancePercent}%`}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Hold back ${c.name}`}
                      checked={held.has(c.userId)}
                      onChange={() => toggleHold(c)}
                    />
                  </td>
                  <td>
                    <select
                      aria-label={`Decision for ${c.name}`}
                      value={x.action}
                      onChange={(e) =>
                        set(c.userId, { action: e.target.value as Action, toClassId: '' })
                      }
                    >
                      <option value="">Decide later</option>
                      <option value="promoted">Promote</option>
                      <option value="repeated">Repeat the year</option>
                      <option value="transferred">Transfer (same year)</option>
                      <option value="left">Leaves the institution</option>
                    </select>
                  </td>
                  <td>
                    {x.action && x.action !== 'left' ? (
                      <select
                        aria-label={`New class for ${c.name}`}
                        value={x.toClassId}
                        onChange={(e) => set(c.userId, { toClassId: e.target.value })}
                      >
                        <option value="">
                          {x.action === 'repeated' ? 'Same class name' : 'Choose class…'}
                        </option>
                        {targets(x.action).map((t) => (
                          <option key={t.id} value={t.id}>
                            {label(t)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="card-body form">
        {missing.length > 0 && (
          <p className="hint">
            Choose a new class for {missing.length} student{missing.length === 1 ? '' : 's'}.
          </p>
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
            disabled={busy || decided.length === 0 || missing.length > 0}
            onClick={apply}
          >
            Apply {decided.length} decision{decided.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </section>
  );
}
