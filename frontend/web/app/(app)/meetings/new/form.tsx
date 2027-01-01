'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';
import { groupBy, zonedToIso } from '../../../../lib/format';
import { DateTimeInput } from '../../../date-time-input';

export interface Audience {
  classes: { id: string; name: string; sectionId: string; section: string; studentIds: string[] }[];
  students: { userId: string; name: string }[];
}

const OWN = { MEETING_NO_STUDENTS: 'Choose at least one class, section or student.' };

/** Create a meeting: details, start now or later, and who is invited (sections, classes, students). */
export function NewMeetingForm({ audience }: { audience: Audience }) {
  const router = useRouter();
  const [now, setNow] = useState(true);
  const [sections, setSections] = useState<Set<string>>(new Set());
  const [classes, setClasses] = useState<Set<string>>(new Set());
  const [students, setStudents] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toggle = (set: Set<string>, put: (s: Set<string>) => void, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    put(next);
  };
  const bySection = groupBy(audience.classes, (c) => c.sectionId);
  const all = sections.size === bySection.length;
  // The same rule the server applies: every student of the chosen sections and classes, plus individuals, once.
  const invited = useMemo(() => {
    const out = new Set(students);
    for (const c of audience.classes)
      if (sections.has(c.sectionId) || classes.has(c.id)) for (const s of c.studentIds) out.add(s);
    return out.size;
  }, [audience.classes, sections, classes, students]);
  const shown = audience.students
    .filter((s) => s.name.toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 60);

  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        const f = new FormData(e.currentTarget);
        const at = String(f.get('startsAt') ?? '');
        const duration = Number(f.get('durationMin') ?? 0);
        const { ok, data } = await send('POST', '/meetings', {
          title: String(f.get('title') ?? ''),
          description: String(f.get('description') ?? '') || undefined,
          now,
          startsAt: now || !at ? undefined : zonedToIso(at),
          durationMin: duration || undefined,
          waitingRoom: f.get('waitingRoom') === 'on',
          sectionIds: [...sections],
          classIds: [...classes].filter(
            (id) => !sections.has(audience.classes.find((c) => c.id === id)?.sectionId ?? ''),
          ),
          studentIds: [...students],
        });
        setBusy(false);
        if (!ok) {
          setErr(
            fieldProblems(data, {
              title: 'Title',
              startsAt: 'Start time',
              durationMin: 'Length',
            }) ?? messageFor(data.code as string | undefined, OWN),
          );
          return;
        }
        router.push(now ? `/meet/${data.joinCode}` : '/meetings');
        router.refresh();
      }}
    >
      <div className="card-body stack-sm">
        <label>
          Title
          <input
            name="title"
            required
            maxLength={120}
            placeholder="e.g. Grade 7 Maths: fractions"
          />
        </label>
        <label>
          Description (optional)
          <textarea name="description" maxLength={2000} rows={2} />
        </label>
        <fieldset className="row">
          <legend>When</legend>
          <label className="mt-check">
            <input type="radio" name="when" checked={now} onChange={() => setNow(true)} /> Start now
          </label>
          <label className="mt-check">
            <input type="radio" name="when" checked={!now} onChange={() => setNow(false)} />{' '}
            Schedule for later
          </label>
        </fieldset>
        <div className="grid-2">
          {!now && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control
            <label>
              Date and start time
              <DateTimeInput name="startsAt" required />
            </label>
          )}
          <label>
            Length in minutes (optional)
            <input type="number" name="durationMin" min={5} max={600} step={5} />
          </label>
        </div>
        <label className="mt-check">
          <input className="switch" type="checkbox" name="waitingRoom" /> Waiting room: I let each
          student in
        </label>

        <fieldset className="stack-sm">
          <legend>Who is invited</legend>
          <label className="mt-check">
            <input
              type="checkbox"
              checked={all}
              onChange={() => setSections(all ? new Set() : new Set(bySection.map(([id]) => id)))}
            />{' '}
            All my classes
          </label>
          {bySection.map(([sid, list]) => (
            <div key={sid} className="mt-pick">
              <label className="mt-check">
                <input
                  type="checkbox"
                  checked={sections.has(sid)}
                  onChange={() => toggle(sections, setSections, sid)}
                />{' '}
                <strong>{list[0]?.section}</strong> (whole section)
              </label>
              <div className="row">
                {list.map((c) => (
                  <label key={c.id} className="mt-check">
                    <input
                      type="checkbox"
                      disabled={sections.has(sid)}
                      checked={sections.has(sid) || classes.has(c.id)}
                      onChange={() => toggle(classes, setClasses, c.id)}
                    />{' '}
                    {c.name} <span className="muted">({c.studentIds.length})</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          <label>
            Add individual students
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name"
            />
          </label>
          {q.trim() && (
            <div className="mt-pick row">
              {shown.map((s) => (
                <label key={s.userId} className="mt-check">
                  <input
                    type="checkbox"
                    checked={students.has(s.userId)}
                    onChange={() => toggle(students, setStudents, s.userId)}
                  />{' '}
                  {s.name}
                </label>
              ))}
              {!shown.length && (
                <span className="muted">No student by that name in your classes.</span>
              )}
            </div>
          )}
          <p className="muted">
            {invited} student{invited === 1 ? '' : 's'} will be invited
            {students.size ? ` (${students.size} picked by name)` : ''}. Each gets one notification,
            however many of your choices include them.
          </p>
        </fieldset>
        <div className="row">
          <button type="submit" className="btn" disabled={busy || !invited}>
            {busy ? 'Creating…' : now ? 'Start the meeting' : 'Schedule the meeting'}
          </button>
        </div>
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </div>
    </form>
  );
}
