'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../../lib/client';
import { DAY_NAMES, type Period } from '../../shared';

// os-s7: the by-hand editor of a draft. After every change the server re-checks every rule.
interface Opt {
  id: string;
  name: string;
}
export interface DraftEntry {
  day: number;
  periodId: string;
  subjectId: string;
  subject: string;
  teacherUserId: string | null;
  teacher: string | null;
  roomId: string | null;
  room: string | null;
  fixed?: boolean;
}
interface Check {
  hard: string[];
  missing: string[];
}

export function DraftGrid({
  versionId,
  classId,
  days,
  periods,
  entries,
  subjects,
  teachers,
  rooms,
  check,
}: {
  versionId: string;
  classId: string;
  days: number[];
  periods: Period[];
  entries: DraftEntry[];
  subjects: { subjectId: string; subject: string; teacherUserId: string | null }[];
  teachers: Opt[];
  rooms: Opt[];
  check: Check | null;
}) {
  const router = useRouter();
  const [sel, setSel] = useState<{ day: number; periodId: string } | null>(null);
  const [teacher, setTeacher] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState<Check | null>(check);
  const at = (d: number, p: string) => entries.find((e) => e.day === d && e.periodId === p);
  const cur = sel ? at(sel.day, sel.periodId) : undefined;

  async function save(f: FormData) {
    if (!sel) return;
    setBusy(true);
    setErr(null);
    const r = await send('PUT', `/timetable/versions/${versionId}/entries`, {
      classId,
      subjectId: String(f.get('subjectId')),
      day: sel.day,
      periodId: sel.periodId,
      teacherUserId: teacher || null,
      roomId: String(f.get('roomId') || '') || null,
    });
    setBusy(false);
    if (!r.ok) return setErr(messageFor(r.data as { code?: string }));
    setNow((r.data as { check?: Check }).check ?? now);
    setSel(null);
    router.refresh();
  }
  async function clear() {
    if (!sel) return;
    setBusy(true);
    const r = await send(
      'DELETE',
      `/timetable/versions/${versionId}/entries?classId=${classId}&day=${sel.day}&periodId=${sel.periodId}`,
    );
    setBusy(false);
    if (!r.ok) return setErr(messageFor(r.data as { code?: string }));
    // DELETE answers with the new check as a body; `send` hands it back in data.
    setNow((r.data as { check?: Check }).check ?? now);
    setSel(null);
    router.refresh();
  }

  return (
    <div className="stack-sm">
      {now && (now.hard.length > 0 || now.missing.length > 0) && (
        <section className="card card-body">
          {now.hard.length > 0 && (
            <>
              <p className="alert">Broken rules ({now.hard.length}):</p>
              <ul className="plain">
                {now.hard.slice(0, 10).map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </>
          )}
          {now.missing.length > 0 && (
            <p className="muted">
              {now.missing.length} planned lessons are still missing in this version.
            </p>
          )}
        </section>
      )}
      <section className="card">
        <div className="table-wrap">
          <table className="table tt">
            <thead>
              <tr>
                <th>Period</th>
                {days.map((d) => (
                  <th key={d}>{DAY_NAMES[d]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      {p.startsAt}–{p.endsAt}
                    </small>
                  </td>
                  {p.isBreak ? (
                    <td className="break" colSpan={days.length}>
                      {p.name}
                    </td>
                  ) : (
                    days.map((d) => {
                      const e = at(d, p.id);
                      return (
                        <td key={d}>
                          <button
                            type="button"
                            className={e ? 'slot filled' : 'slot'}
                            aria-label={`${DAY_NAMES[d]} ${p.name}`}
                            onClick={() => {
                              setSel({ day: d, periodId: p.id });
                              setTeacher(e?.teacherUserId ?? '');
                              setErr(null);
                            }}
                          >
                            {e ? (
                              <>
                                <strong>{e.subject}</strong>
                                <small>{[e.teacher, e.room].filter(Boolean).join(' · ')}</small>
                              </>
                            ) : (
                              <small>+ add</small>
                            )}
                          </button>
                        </td>
                      );
                    })
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {sel && (
        <form
          className="form card card-body"
          key={`${sel.day}-${sel.periodId}`}
          onSubmit={(e) => {
            e.preventDefault();
            void save(new FormData(e.currentTarget));
          }}
        >
          <h3>
            {DAY_NAMES[sel.day]}, {periods.find((p) => p.id === sel.periodId)?.name}
          </h3>
          <label>
            Subject
            <select
              name="subjectId"
              required
              defaultValue={cur?.subjectId ?? ''}
              onChange={(e) =>
                setTeacher(
                  subjects.find((s) => s.subjectId === e.target.value)?.teacherUserId ?? '',
                )
              }
            >
              <option value="" disabled>
                Choose a subject
              </option>
              {subjects.map((s) => (
                <option key={s.subjectId} value={s.subjectId}>
                  {s.subject}
                </option>
              ))}
            </select>
          </label>
          <label>
            Teacher <span className="hint">(optional)</span>
            <select value={teacher} onChange={(e) => setTeacher(e.target.value)}>
              <option value="">— none —</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Room <span className="hint">(optional)</span>
            <select name="roomId" defaultValue={cur?.roomId ?? ''}>
              <option value="">— none —</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          {err && (
            <p role="alert" className="alert">
              {err}
            </p>
          )}
          <div className="row">
            <button type="submit" className="btn" disabled={busy}>
              Save lesson
            </button>
            {cur && (
              <button type="button" className="btn secondary" disabled={busy} onClick={clear}>
                Clear slot
              </button>
            )}
            <button type="button" className="btn ghost" onClick={() => setSel(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
