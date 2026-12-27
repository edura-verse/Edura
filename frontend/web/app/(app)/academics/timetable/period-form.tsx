'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';
import { TimeInput } from '../../../time-input';
import { CampusChoice } from '../../kit';
import type { Period } from './grid';

type Opt = { id: string; name: string };
export type CourseOpt = {
  id: string;
  name: string;
  teacherUserId: string | null;
  campusId: string;
};
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Add a period: the time slot (made once, then reused by number) and the lesson that fills it:
 * which course (it brings its class and subject), which teacher, on which days.
 * A break is only a time slot. Double-bookings are refused by the server, day by day.
 */
export function PeriodForm({
  periods,
  courses,
  teachers,
  rooms,
  picker,
}: {
  /** The form asks for a campus (organization level with several campuses). */
  picker: boolean;
  periods: Period[];
  courses: CourseOpt[];
  teachers: Opt[];
  rooms: Opt[];
}) {
  const router = useRouter();
  const [no, setNo] = useState(periods.length + 1);
  const [isBreak, setIsBreak] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Picking a course fills in its teacher; the teacher can still be changed.
  const [teacher, setTeacher] = useState('');
  // The campus picked at the top ('' = all campuses). Periods and courses follow it: a campus's
  // lessons go in its own periods or in periods shared by every campus.
  const [campus, setCampus] = useState('');
  const existing = picker
    ? (periods.find((p) => p.periodNo === no && (p.campusId ?? '') === campus) ??
      periods.find((p) => p.periodNo === no && !p.campusId))
    : periods.find((p) => p.periodNo === no);
  const shown = courses.filter((c) => !campus || c.campusId === campus);
  const lesson = existing ? !existing.isBreak : !isBreak;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const campusId = String(f.get('campusId') ?? '') || undefined;
    const days = f.getAll('day').map(Number);
    if (lesson && !days.length) return setMsg({ ok: false, text: 'Tick at least one day.' });
    setBusy(true);
    setMsg(null);

    let periodId = existing?.id;
    if (!periodId) {
      const startsAt = String(f.get('startsAt') ?? '');
      const endsAt = String(f.get('endsAt') ?? '');
      if (!startsAt || !endsAt) {
        setBusy(false);
        return setMsg({ ok: false, text: 'Choose the hour and minutes for Starts and Ends.' });
      }
      // "HH:MM" in 24-hour form compares as text.
      if (endsAt <= startsAt) {
        setBusy(false);
        return setMsg({
          ok: false,
          text: 'The period must end after it starts. Check the times and AM/PM.',
        });
      }
      const r = await send('POST', '/timetable/periods', {
        campusId,
        periodNo: no,
        name: isBreak ? 'Break' : `Period ${no}`,
        startsAt,
        endsAt,
        isBreak,
      });
      if (!r.ok) {
        setBusy(false);
        return setMsg({
          ok: false,
          text:
            fieldProblems(r.data, {
              periodNo: 'Period number',
              startsAt: 'Starts',
              endsAt: 'Ends',
            }) ?? messageFor(r.data.code),
        });
      }
      periodId = String(r.data.id);
    }

    const failed: string[] = [];
    if (lesson) {
      for (const d of days) {
        const r = await send('PUT', '/timetable/entries', {
          courseId: String(f.get('courseId')),
          day: d,
          periodId,
          teacherUserId: teacher,
          roomId: String(f.get('roomId') || '') || null,
        });
        if (!r.ok)
          failed.push(
            `${DAYS[d - 1]}: ${fieldProblems(r.data, { periodId: 'Period', courseId: 'Course' }) ?? messageFor(r.data.code)}`,
          );
      }
    }
    setBusy(false);
    router.refresh();
    if (failed.length) {
      setMsg({ ok: false, text: `Saved, except ${failed.join(' ')}` });
    } else {
      setMsg({ ok: true, text: lesson ? 'Period and lessons saved.' : 'Break saved.' });
      form.reset();
      setTeacher('');
      setNo(existing ? no : no + 1);
      setIsBreak(false);
    }
  }

  return (
    <form
      className="form card card-body"
      onSubmit={onSubmit}
      onChange={(e) => {
        const t = e.target as unknown as HTMLSelectElement;
        if (t.name === 'campusId') setCampus(t.value);
      }}
    >
      <CampusChoice kind="shared" />
      <label>
        Period number (order in the day)
        <input
          type="number"
          min={1}
          max={30}
          required
          value={no}
          onChange={(e) => setNo(Number(e.target.value))}
        />
      </label>
      {existing ? (
        <p className="hint">
          {existing.name} already runs {existing.startsAt}–{existing.endsAt}.
          {existing.isBreak
            ? ' It is a break, so no lessons go in it.'
            : ' This adds a lesson to it.'}
        </p>
      ) : (
        <>
          <div className="grid-2">
            {/* biome-ignore lint/a11y/noLabelWithoutControl: TimeInput renders the selects */}
            <label>
              Starts
              <TimeInput name="startsAt" required />
            </label>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: TimeInput renders the selects */}
            <label>
              Ends
              <TimeInput name="endsAt" required />
            </label>
          </div>
          <label className="check">
            <input
              className="switch"
              type="checkbox"
              checked={isBreak}
              onChange={(e) => setIsBreak(e.target.checked)}
            />{' '}
            This is a break (no lessons)
          </label>
        </>
      )}
      {lesson && (
        <>
          <label>
            Course
            <select
              name="courseId"
              required
              defaultValue=""
              onChange={(e) =>
                setTeacher(courses.find((c) => c.id === e.target.value)?.teacherUserId ?? '')
              }
            >
              <option value="" disabled>
                {shown.length ? 'Choose a course' : 'No courses in this campus yet'}
              </option>
              {shown.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Teacher who takes it
            <select
              name="teacherUserId"
              required
              value={teacher}
              onChange={(e) => setTeacher(e.target.value)}
            >
              <option value="" disabled>
                Choose a teacher
              </option>
              {teachers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Room <span className="hint">(optional)</span>
            <select name="roomId" defaultValue="">
              <option value="">— none —</option>
              {rooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="choice">
            <legend>Days</legend>
            {DAYS.map((d, i) => (
              <label key={d} className="check">
                <input type="checkbox" name="day" value={i + 1} defaultChecked /> {d}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <button className="btn" type="submit" disabled={busy}>
        {busy ? 'Saving…' : existing ? 'Add lesson' : 'Add period'}
      </button>
    </form>
  );
}
