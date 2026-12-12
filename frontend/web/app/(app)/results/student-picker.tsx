'use client';

import { useState } from 'react';

type Student = { userId: string; name: string };

/**
 * Step 1 of a per-student page: pick a class, then one of its students (loaded without reloading
 * the page). "Open" goes to `action`, the student's own page.
 */
export function StudentPicker({
  action,
  classes,
  classId: classId0,
  studentUserId,
  students: students0,
}: {
  action: string;
  classes: { id: string; name: string }[];
  classId?: string;
  studentUserId?: string;
  /** The students of `classId`, when coming back from a student's page. */
  students?: Student[];
}) {
  const [classId, setClassId] = useState(classId0 ?? '');
  const [students, setStudents] = useState<Student[] | null>(students0 ?? null);

  async function load(id: string) {
    setClassId(id);
    setStudents(null);
    if (!id) return;
    const r = await fetch(`/api/academics/classes/${id}`, { credentials: 'same-origin' });
    const d = r.ok ? ((await r.json()) as { students: Student[] }) : { students: [] };
    setStudents(d.students);
  }

  return (
    <form method="get" action={action} className="inline-form form card card-body">
      <label>
        Class
        <select name="classId" value={classId} onChange={(e) => load(e.target.value)} required>
          <option value="">Choose…</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Student
        <select
          key={classId}
          name="studentUserId"
          defaultValue={classId === classId0 ? (studentUserId ?? '') : ''}
          disabled={!students?.length}
          required
        >
          <option value="">{classId && !students ? 'Loading…' : 'Choose…'}</option>
          {(students ?? []).map((s) => (
            <option key={s.userId} value={s.userId}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <button className="btn" type="submit">
        Open
      </button>
    </form>
  );
}
