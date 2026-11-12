'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

export interface Period {
  id: string;
  campusId?: string | null;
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
type CourseOpt = Opt & { classId: string; teacherUserId: string | null; courseName: string };
const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The weekly grid. Click a slot to put a lesson in it; the server refuses double-bookings. */
export function Grid({
  classId,
  days,
  periods,
  entries,
  courses,
  teachers,
  rooms,
  canEdit,
  heading,
}: {
  classId?: string;
  /** Whose timetable this is, shown as the card's title bar (e.g. "Teacher timetable", "Adeel Akhtar"). */
  heading?: { kind: string; name: string };
  days: number[];
  periods: Period[];
  entries: Entry[];
  courses: CourseOpt[];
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
  // This class's courses; a lesson already placed shows as the course of the same name.
  const mine = courses.filter((c) => c.classId === classId);
  const curCourse = cur
    ? mine.find((c) => c.courseName.toLowerCase() === cur.subject.toLowerCase())
    : undefined;
  const [teacher, setTeacher] = useState('');

  async function save(f: FormData) {
    if (!sel || !classId) return;
    setBusy(true);
    setErr(null);
    const r = await send('PUT', '/timetable/entries', {
      courseId: String(f.get('courseId')),
      day: sel.day,
      periodId: sel.periodId,
      teacherUserId: teacher || null,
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
        {heading && (
          <header className="tt-head">
            <p className="eyebrow">{heading.kind}</p>
            <h2>{heading.name}</h2>
          </header>
        )}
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
                    // A slot without lessons: break, assembly, dispersal. Its own name says which.
                    <td className="break" colSpan={days.length}>
                      {p.name}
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
                                setTeacher(e?.teacherUserId ?? '');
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
            Course
            <select
              name="courseId"
              required
              defaultValue={curCourse?.id ?? ''}
              onChange={(e) =>
                setTeacher(mine.find((c) => c.id === e.target.value)?.teacherUserId ?? '')
              }
            >
              <option value="" disabled>
                {mine.length ? 'Choose a course' : 'No courses for this class yet'}
              </option>
              {mine.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.courseName}
                </option>
              ))}
            </select>
          </label>
          <label>
            Teacher <span className="hint">(optional)</span>
            <select
              name="teacherUserId"
              value={teacher}
              onChange={(e) => setTeacher(e.target.value)}
            >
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
