'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../lib/client';
import { DAY_NAMES, type Period } from '../shared';

// os-s7: the four parts of Scheduling Setup.
export interface SetupClass {
  id: string;
  name: string;
  size: number | null;
  subjects: {
    subjectId: string;
    subject: string;
    teacher: string | null;
    periodsPerWeek: number;
    needsRoomType: string | null;
    allowDouble: boolean;
  }[];
}
export interface SetupRoom {
  id: string;
  name: string;
  capacity: number | null;
  roomType: string;
}
export interface SetupTeacher {
  userId: string;
  name: string;
  limits: { maxPerDay: number | null; maxPerWeek: number | null; maxConsecutive: number | null };
  cells: { day: number; periodId: string; kind: string }[];
}
export interface SetupFixed {
  id: string;
  classId: string;
  subjectId: string;
  subject: string;
  day: number;
  periodId: string;
  teacherUserId: string | null;
  roomId: string | null;
}

const ROOM_TYPES = [
  ['classroom', 'Classroom'],
  ['lab', 'Science lab'],
  ['computer', 'Computer lab'],
  ['hall', 'Hall'],
] as const;
const roomTypeLabel = (t: string) => ROOM_TYPES.find((x) => x[0] === t)?.[1] ?? t;

function useSave() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function run(call: () => ReturnType<typeof send>, okText: string) {
    setBusy(true);
    setMsg(null);
    const r = await call();
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, text: okText });
      router.refresh();
    } else setMsg({ ok: false, text: messageFor(r.data as { code?: string }) });
    return r.ok;
  }
  return { busy, msg, run, setMsg };
}
const Note = ({ msg }: { msg: { ok: boolean; text: string } | null }) =>
  msg ? (
    <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'alert'}>
      {msg.text}
    </p>
  ) : null;

/** Periods a week, the room a subject needs and whether it may take two periods in a row. */
export function RequirementsForm({
  classes,
  slotsPerWeek,
}: {
  classes: SetupClass[];
  slotsPerWeek: number;
}) {
  const key = (c: string, s: string) => `${c}:${s}`;
  const initial = new Map(
    classes.flatMap((c) =>
      c.subjects.map((s) => [
        key(c.id, s.subjectId),
        { n: s.periodsPerWeek, room: s.needsRoomType ?? '', dbl: s.allowDouble },
      ]),
    ),
  );
  const [vals, setVals] = useState(initial);
  const { busy, msg, run } = useSave();
  const set = (k: string, patch: Partial<{ n: number; room: string; dbl: boolean }>) =>
    setVals((m) =>
      new Map(m).set(k, { ...(m.get(k) as { n: number; room: string; dbl: boolean }), ...patch }),
    );
  const total = (c: SetupClass) =>
    c.subjects.reduce((n, s) => n + (vals.get(key(c.id, s.subjectId))?.n ?? 0), 0);
  const changed = classes.flatMap((c) =>
    c.subjects.flatMap((s) => {
      const k = key(c.id, s.subjectId);
      const a = vals.get(k);
      const b = initial.get(k);
      return a && b && (a.n !== b.n || a.room !== b.room || a.dbl !== b.dbl)
        ? [
            {
              classId: c.id,
              subjectId: s.subjectId,
              periodsPerWeek: a.n,
              needsRoomType: a.room || null,
              allowDouble: a.dbl,
            },
          ]
        : [];
    }),
  );
  if (classes.length === 0)
    return <p className="empty-state card">No classes in the current academic year yet.</p>;
  return (
    <div className="stack-sm">
      {classes.map((c) => (
        <section className="card" key={c.id}>
          <header className="card-head">
            <h3>{c.name}</h3>
            <span className={total(c) > slotsPerWeek ? 'alert' : 'muted'}>
              {total(c)} of {slotsPerWeek} periods a week
              {c.size ? ` · ${c.size} students` : ''}
            </span>
          </header>
          <div className="card-body table-wrap">
            {c.subjects.length === 0 ? (
              <p className="muted">
                This class has no subjects yet. Add them under Classes &amp; Year Groups.
              </p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Teacher</th>
                    <th>Periods a week</th>
                    <th>Needs</th>
                    <th>Two in a row</th>
                  </tr>
                </thead>
                <tbody>
                  {c.subjects.map((s) => {
                    const k = key(c.id, s.subjectId);
                    const v = vals.get(k) as { n: number; room: string; dbl: boolean };
                    return (
                      <tr key={k}>
                        <td>{s.subject}</td>
                        <td>{s.teacher ?? <span className="muted">none yet</span>}</td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={60}
                            value={v.n}
                            aria-label={`${s.subject} periods a week for ${c.name}`}
                            onChange={(e) =>
                              set(k, { n: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })
                            }
                          />
                        </td>
                        <td>
                          <select
                            value={v.room}
                            aria-label={`${s.subject} room type for ${c.name}`}
                            onChange={(e) => set(k, { room: e.target.value })}
                          >
                            <option value="">Any room</option>
                            {ROOM_TYPES.map(([val, label]) => (
                              <option key={val} value={val}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            checked={v.dbl}
                            aria-label={`${s.subject} may take two periods in a row for ${c.name}`}
                            onChange={(e) => set(k, { dbl: e.target.checked })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      ))}
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={busy || changed.length === 0}
          onClick={() =>
            run(
              () => send('PUT', '/timetable/scheduling/requirements', { rows: changed }),
              'Saved.',
            )
          }
        >
          Save periods ({changed.length} changed)
        </button>
        <Note msg={msg} />
      </div>
    </div>
  );
}

/** A teacher's limits and the hours they cannot teach (or prefer). */
export function TeachersForm({
  teachers,
  periods,
  days,
  campusId,
}: {
  teachers: SetupTeacher[];
  periods: Period[];
  days: number[];
  campusId: string;
}) {
  const [who, setWho] = useState(teachers[0]?.userId ?? '');
  const t = teachers.find((x) => x.userId === who);
  const teaching = periods.filter((p) => !p.isBreak);
  const [cells, setCells] = useState<Map<string, string>>(
    () =>
      new Map(
        teachers.flatMap((x) => x.cells.map((c) => [`${x.userId}:${c.day}:${c.periodId}`, c.kind])),
      ),
  );
  const [limits, setLimits] = useState<Map<string, [string, string, string]>>(
    () =>
      new Map(
        teachers.map((x) => [
          x.userId,
          [
            String(x.limits.maxPerDay ?? ''),
            String(x.limits.maxPerWeek ?? ''),
            String(x.limits.maxConsecutive ?? ''),
          ],
        ]),
      ),
  );
  const a = useSave();
  const b = useSave();
  if (teachers.length === 0) return <p className="empty-state card">There are no teachers yet.</p>;
  const next = (k: string) => {
    const cur = cells.get(k) ?? '';
    const n = cur === '' ? 'unavailable' : cur === 'unavailable' ? 'preferred' : '';
    setCells((m) => {
      const c = new Map(m);
      if (n) c.set(k, n);
      else c.delete(k);
      return c;
    });
  };
  const lim = limits.get(who) ?? ['', '', ''];
  const num = (v: string) => (v.trim() === '' ? null : Math.max(1, Math.min(60, Number(v) || 1)));
  return (
    <section className="card">
      <div className="card-body stack-sm">
        <label>
          Teacher
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            {teachers.map((x) => (
              <option key={x.userId} value={x.userId}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        {t && (
          <>
            <div className="row">
              {(['Most periods a day', 'Most periods a week', 'Most in a row'] as const).map(
                (label, i) => (
                  <label key={label}>
                    {label} <span className="hint">(blank = no limit)</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={lim[i]}
                      onChange={(e) =>
                        setLimits((m) => {
                          const c = new Map(m);
                          const v = [...lim] as [string, string, string];
                          v[i] = e.target.value;
                          c.set(who, v);
                          return c;
                        })
                      }
                    />
                  </label>
                ),
              )}
              <button
                type="button"
                className="btn secondary"
                disabled={a.busy}
                onClick={() =>
                  a.run(
                    () =>
                      send('PUT', `/timetable/scheduling/limits/${who}`, {
                        maxPerDay: num(lim[0]),
                        maxPerWeek: num(lim[1]),
                        maxConsecutive: num(lim[2]),
                      }),
                    'Limits saved.',
                  )
                }
              >
                Save limits
              </button>
            </div>
            <Note msg={a.msg} />
            <p className="muted">
              Click a period to cycle it: free, <strong>cannot teach</strong>,{' '}
              <strong>prefers</strong>.
            </p>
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
                  {teaching.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong>
                        <small className="muted" style={{ display: 'block' }}>
                          {p.startsAt}–{p.endsAt}
                        </small>
                      </td>
                      {days.map((d) => {
                        const k = `${who}:${d}:${p.id}`;
                        const kind = cells.get(k) ?? '';
                        return (
                          <td key={d}>
                            <button
                              type="button"
                              className={kind ? 'slot filled' : 'slot'}
                              onClick={() => next(k)}
                              aria-label={`${t.name}, ${DAY_NAMES[d]} ${p.name}: ${kind || 'free'}`}
                            >
                              <small>
                                {kind === 'unavailable'
                                  ? 'cannot teach'
                                  : kind === 'preferred'
                                    ? 'prefers'
                                    : ''}
                              </small>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={b.busy}
                onClick={() =>
                  b.run(
                    () =>
                      send(
                        'PUT',
                        `/timetable/scheduling/availability/${who}?campusId=${campusId}`,
                        {
                          cells: [...cells.entries()]
                            .filter(([k]) => k.startsWith(`${who}:`))
                            .map(([k, kind]) => {
                              const [, day, periodId] = k.split(':');
                              return { day: Number(day), periodId, kind };
                            }),
                        },
                      ),
                    'Hours saved.',
                  )
                }
              >
                Save hours
              </button>
              <Note msg={b.msg} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** What kind of room each room is, and how many it seats. */
export function RoomsForm({ rooms }: { rooms: SetupRoom[] }) {
  const [vals, setVals] = useState(
    new Map(rooms.map((r) => [r.id, { type: r.roomType, cap: String(r.capacity ?? '') }])),
  );
  const { busy, msg, run } = useSave();
  if (rooms.length === 0)
    return <p className="empty-state card">No rooms yet. Add rooms under Timetables.</p>;
  return (
    <section className="card">
      <div className="card-body table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Room</th>
              <th>Type</th>
              <th>Seats</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rooms.map((r) => {
              const v = vals.get(r.id) as { type: string; cap: string };
              const dirty = v.type !== r.roomType || v.cap !== String(r.capacity ?? '');
              return (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>
                    <select
                      value={v.type}
                      aria-label={`Type of ${r.name}`}
                      onChange={(e) =>
                        setVals((m) => new Map(m).set(r.id, { ...v, type: e.target.value }))
                      }
                    >
                      {ROOM_TYPES.map(([val, label]) => (
                        <option key={val} value={val}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      type="number"
                      min={1}
                      value={v.cap}
                      aria-label={`Seats in ${r.name}`}
                      onChange={(e) =>
                        setVals((m) => new Map(m).set(r.id, { ...v, cap: e.target.value }))
                      }
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy || !dirty}
                      onClick={() =>
                        run(
                          () =>
                            send('PATCH', `/academics/rooms/${r.id}`, {
                              roomType: v.type,
                              capacity: v.cap.trim() === '' ? null : Number(v.cap),
                            }),
                          `${r.name} saved (${roomTypeLabel(v.type)}).`,
                        )
                      }
                    >
                      Save
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Note msg={msg} />
      </div>
    </section>
  );
}

/** Lessons that must stay where they are: the generator plans everything else around them. */
export function FixedForm({
  fixed,
  classes,
  periods,
  days,
  teachers,
  rooms,
  campusId,
}: {
  fixed: SetupFixed[];
  classes: SetupClass[];
  periods: Period[];
  days: number[];
  teachers: SetupTeacher[];
  rooms: SetupRoom[];
  campusId: string;
}) {
  const { busy, msg, run } = useSave();
  const [classId, setClassId] = useState(classes[0]?.id ?? '');
  const cls = classes.find((c) => c.id === classId);
  const name = (id: string) => classes.find((c) => c.id === id)?.name ?? '';
  const per = (id: string) => periods.find((p) => p.id === id);
  async function add(f: FormData) {
    const ok = await run(
      () =>
        send('POST', `/timetable/scheduling/fixed?campusId=${campusId}`, {
          classId,
          subjectId: String(f.get('subjectId')),
          day: Number(f.get('day')),
          periodId: String(f.get('periodId')),
          teacherUserId: String(f.get('teacherUserId') || '') || null,
          roomId: String(f.get('roomId') || '') || null,
        }),
      'Pinned.',
    );
    return ok;
  }
  return (
    <section className="card">
      <div className="card-body stack-sm">
        {fixed.length === 0 ? (
          <p className="muted">No lessons are pinned.</p>
        ) : (
          <ul className="plain">
            {fixed.map((f) => (
              <li key={f.id} className="row">
                <span>
                  {name(f.classId)}: {f.subject}, {DAY_NAMES[f.day]} {per(f.periodId)?.name}
                </span>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() =>
                    run(() => send('DELETE', `/timetable/scheduling/fixed/${f.id}`), 'Removed.')
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void add(new FormData(e.currentTarget));
          }}
        >
          <div className="row">
            <label>
              Class
              <select value={classId} onChange={(e) => setClassId(e.target.value)}>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Subject
              <select name="subjectId" required key={classId}>
                {(cls?.subjects ?? []).map((s) => (
                  <option key={s.subjectId} value={s.subjectId}>
                    {s.subject}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Day
              <select name="day">
                {days.map((d) => (
                  <option key={d} value={d}>
                    {DAY_NAMES[d]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Period
              <select name="periodId">
                {periods
                  .filter((p) => !p.isBreak)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.startsAt})
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="row">
            <label>
              Teacher <span className="hint">(optional)</span>
              <select name="teacherUserId">
                <option value="">Usual teacher</option>
                {teachers.map((t) => (
                  <option key={t.userId} value={t.userId}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Room <span className="hint">(optional)</span>
              <select name="roomId">
                <option value="">Any room</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn" type="submit" disabled={busy || !classId}>
              Pin lesson
            </button>
          </div>
          <Note msg={msg} />
        </form>
      </div>
    </section>
  );
}
