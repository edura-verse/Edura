'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { fmtDate } from '../../../../lib/format';
import { hintProps } from '../../../../lib/hints';
import { DateInput } from '../../../date-input';
import { InfoHint } from '../../info-hint';
import { Person } from '../../people-ui';

const OPTIONS = [
  ['present', 'Present'],
  ['late', 'Late'],
  ['absent', 'Absent'],
  ['leave', 'Leave'],
] as const;
type Status = (typeof OPTIONS)[number][0];

export function Sheet({
  courseId,
  date,
  today,
  students,
  canMark,
  firstLesson = false,
  datePicker = true,
}: {
  courseId: string;
  date: string;
  today: string;
  students: { studentUserId: string; name: string; status: string | null }[];
  canMark: boolean;
  /** The class's first lesson of the day: saving it also fills the class's daily attendance. */
  firstLesson?: boolean;
  /** Off when the page around it has its own date field (the daily attendance page). */
  datePicker?: boolean;
}) {
  const router = useRouter();
  // Unmarked students start as present, the usual case; the teacher changes the exceptions.
  const [marks, setMarks] = useState<Record<string, Status>>(
    Object.fromEntries(students.map((s) => [s.studentUserId, (s.status as Status) ?? 'present'])),
  );
  const alreadyMarked = students.some((s) => s.status);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const count = (s: Status) => Object.values(marks).filter((v) => v === s).length;

  async function save() {
    setBusy(true);
    setNote(null);
    const { ok, data } = await send('PUT', '/attendance', {
      courseId,
      date,
      marks: Object.entries(marks).map(([studentUserId, status]) => ({ studentUserId, status })),
    });
    setBusy(false);
    if (ok) {
      setNote({
        ok: true,
        text: data.dailyRegister
          ? "Attendance saved, and the class's daily attendance with it."
          : 'Attendance saved.',
      });
      router.refresh();
    } else {
      setNote({
        ok: false,
        text: messageFor(data.code, {
          ATTENDANCE_DATE_IN_FUTURE: 'Attendance cannot be marked for a future date.',
        }),
      });
    }
  }

  return (
    <section className="card">
      <div className="toolbar">
        {datePicker && (
          <label className="inline">
            Date
            <DateInput value={date} max={today} onChange={(d) => d && router.push(`?date=${d}`)} />
          </label>
        )}
        <span className="muted">
          {fmtDate(date)} · {count('present')} present · {count('late')} late · {count('absent')}{' '}
          absent · {count('leave')} leave
        </span>
      </div>
      {firstLesson && (
        <p className="hint">
          First lesson of the day: saving also fills the class's daily attendance.
        </p>
      )}
      {students.length === 0 ? (
        <p className="empty-state">No students in this course yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <tbody>
              {students.map((s) => (
                <tr key={s.studentUserId}>
                  <td>
                    <Person name={s.name} />
                  </td>
                  <td className="actions">
                    <fieldset className="seg rate" disabled={!canMark}>
                      <legend className="sr-only">Attendance for {s.name}</legend>
                      {OPTIONS.map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className={value}
                          aria-pressed={marks[s.studentUserId] === value}
                          {...hintProps(`attendance.mark.${value}`)}
                          onClick={() => setMarks((m) => ({ ...m, [s.studentUserId]: value }))}
                        >
                          {label}
                        </button>
                      ))}
                    </fieldset>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canMark && students.length > 0 && (
        <div className="toolbar foot">
          <div className="row">
            <button
              type="button"
              className="btn secondary small"
              {...hintProps('attendance.all_present')}
              onClick={() =>
                setMarks(Object.fromEntries(students.map((s) => [s.studentUserId, 'present'])))
              }
            >
              Mark all present
            </button>
            {note && (
              <span role="status" className={note.ok ? 'status ok' : 'alert'}>
                {note.text}
              </span>
            )}
          </div>
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={save}
              disabled={busy}
              {...hintProps('attendance.subject.save')}
            >
              {busy ? 'Saving…' : alreadyMarked ? 'Update attendance' : 'Save attendance'}
            </button>
            <InfoHint id="attendance.subject.save" />
          </div>
        </div>
      )}
    </section>
  );
}
