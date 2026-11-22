'use client';

import { useEffect, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

interface Option {
  id: string;
  name: string;
}

/**
 * A teacher rewards a student with points and a reason. Given a `studentId` (on a student's page)
 * it is a single field; otherwise pick a course, then one of its students.
 */
export function AwardForm({ studentId }: { studentId?: string }) {
  const [courses, setCourses] = useState<Option[]>([]);
  const [courseId, setCourseId] = useState('');
  const [students, setStudents] = useState<Option[]>([]);
  const [student, setStudent] = useState(studentId ?? '');
  const [points, setPoints] = useState('5');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (studentId) return;
    void fetch('/api/courses', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { id: string; name: string }[]) =>
        setCourses(rows.map((c) => ({ id: c.id, name: c.name }))),
      )
      .catch(() => setCourses([]));
  }, [studentId]);
  useEffect(() => {
    if (!courseId) return setStudents([]);
    void fetch(`/api/courses/${courseId}`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { students: [] }))
      .then((c: { students: { userId: string; name: string }[] }) =>
        setStudents(c.students.map((s) => ({ id: s.userId, name: s.name }))),
      )
      .catch(() => setStudents([]));
  }, [courseId]);

  return (
    <section className="card quiz-form">
      <header className="card-head">
        <h2>Give points</h2>
      </header>
      <form
        className="card-body stack-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMsg(null);
          const { ok, data } = await send('POST', '/learning/awards', {
            studentUserId: student,
            points: Number(points),
            note,
          });
          setBusy(false);
          setMsg(
            ok
              ? { ok: true, text: `Gave ${points} points.` }
              : { ok: false, text: messageFor(data.code as string | undefined) },
          );
          if (ok) setNote('');
        }}
      >
        <div className="grid-2">
          {!studentId && (
            <>
              <label>
                Course
                <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                  <option value="">Choose a course…</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Student
                <select required value={student} onChange={(e) => setStudent(e.target.value)}>
                  <option value="">Choose a student…</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label>
            Points (1 to 50)
            <input
              type="number"
              min={1}
              max={50}
              required
              value={points}
              onChange={(e) => setPoints(e.target.value)}
            />
          </label>
          <label>
            Reason (the student sees this)
            <input
              type="text"
              required
              minLength={2}
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>
        <div className="row">
          <button type="submit" className="btn" disabled={busy || !student}>
            {busy ? 'Giving…' : 'Give points'}
          </button>
          {msg && (
            <span
              role={msg.ok ? 'status' : 'alert'}
              className={msg.ok ? 'status ok' : 'alert inline-alert'}
            >
              {msg.text}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
