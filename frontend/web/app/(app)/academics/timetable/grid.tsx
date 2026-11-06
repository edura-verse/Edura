'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

export interface Period {
  id: string;
  periodNo: number;
  name: string;
  startsAt: string;
  endsAt: string;
  isBreak: boolean;
}
export interface Entry {
  day: number;
  periodId: string;
  subject: string;
  subjectId: string;
  teacher: string | null;
  teacherUserId: string | null;
  room: string | null;
  roomId: string | null;
  className?: string;
}
type Opt = { id: string; name: string };
const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The weekly grid. Click a slot to put a lesson in it; the server refuses double-bookings. */
export function Grid({
  classId,
  days,
  periods,
  entries,
  subjects,
  teachers,
  rooms,
  canEdit,
}: {
  classId?: string;
  days: number[];
  periods: Period[];
  entries: Entry[];
  subjects: Opt[];
  teachers: Opt[];
  rooms: Opt[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [sel, setSel] = useState<{ day: number; periodId: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const at = (d: number, p: string) => entries.find((e) => e.day === d && e.periodId === p);
  const cur = sel ? at(sel.day, sel.periodId) : undefined;

  async function save(f: FormData) {
    if (!sel || !classId) return;
    setBusy(true);
    setErr(null);
    const r = await send('PUT', '/timetable/entries', {
      classId,
      day: sel.day,
      periodId: sel.periodId,
      subjectId: String(f.get('subjectId')),
      teacherUserId: String(f.get('teacherUserId') || '') || null,
      roomId: String(f.get('roomId') || '') || null,
    });
    setBusy(false);
    if (r.ok) {
      setSel(null);
      router.refresh();
    } else setErr(messageFor(r.data.code));
  }
  async function clear() {
    if (!sel || !classId) return;
    setBusy(true);
    const r = await send(
      'DELETE',
      `/timetable/entries?classId=${classId}&day=${sel.day}&periodId=${sel.periodId}`,
    );
    setBusy(false);
    if (r.ok) {
      setSel(null);
      router.refresh();
    } else setErr(messageFor(r.data.code));
  }

  return (
    <div className="stack-sm">
      <section className="card">
        <div className="table-wrap">
          <table className="table tt">
            <thead>
              <tr>
                <th>Period</th>
                {days.map((d) => (
                  <th key={d}>{DAYS[d]}</th>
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
                      Break
                    </td>
                  ) : (
                    days.map((d) => {
                      const e = at(d, p.id);
                      const body = e ? (
                        <>
                          <strong>{e.subject}</strong>
                          <small>
                            {[e.className, e.teacher, e.room].filter(Boolean).join(' · ')}
                          </small>
                        </>
                      ) : (
                        <small>{canEdit && classId ? '+ add' : ''}</small>
                      );
                      return (
                        <td key={d}>
                          {canEdit && classId ? (
                            <button
                              type="button"
                              className={e ? 'slot filled' : 'slot'}
                              onClick={() => {
                                setSel({ day: d, periodId: p.id });
                                setErr(null);
                              }}
                              aria-label={`${DAYS[d]} ${p.name}`}
                            >
                              {body}
                            </button>
                          ) : (
                            <div
                              className={e ? 'slot filled' : 'slot'}
                              style={{ cursor: 'default' }}
                            >
                              {body}
                            </div>
                          )}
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
            {DAYS[sel.day]}, {periods.find((p) => p.id === sel.periodId)?.name}
          </h3>
          <label>
            Subject
            <select name="subjectId" required defaultValue={cur?.subjectId ?? ''}>
              <option value="">Choose…</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Teacher <span className="hint">(optional)</span>
            <select name="teacherUserId" defaultValue={cur?.teacherUserId ?? ''}>
              <option value="">— none —</option>
              {teachers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Room <span className="hint">(optional)</span>
            <select name="roomId" defaultValue={cur?.roomId ?? ''}>
              <option value="">— none —</option>
              {rooms.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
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
