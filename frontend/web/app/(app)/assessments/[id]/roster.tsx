'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

/**
 * A course keeps its own list of students, so an assessment can have nobody, or miss someone who
 * joined the class later. Say which, and add them from here.
 */
export function Roster({
  courseId,
  classId,
  className,
  missing,
  count,
  canAdd,
}: {
  courseId: string;
  classId: string | null;
  /** "Grade 5 — Primary", or '' for a course with no class. */
  className: string;
  /** Students of the class who are not in the course. */
  missing: string[];
  /** Students already in the course. */
  count: number;
  canAdd: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = missing.length;
  if (count > 0 && n === 0) return null;
  const students = `${n} student${n === 1 ? '' : 's'}`;

  async function add() {
    setBusy(true);
    setError(null);
    const r = await send('POST', `/courses/${courseId}/students`, { studentUserIds: missing });
    setBusy(false);
    if (r.ok) router.refresh();
    else setError(messageFor(r.data.code));
  }

  return (
    <section className="card">
      <div className="card-body stack-sm">
        {count === 0 && <h2>No students have been added to this course yet</h2>}
        <p className="muted">
          {count > 0
            ? `${students} of ${className} ${n === 1 ? 'is' : 'are'} not in this course.`
            : n > 0
              ? `A course keeps its own student list. Add everyone in ${className}, or choose them one by one.`
              : classId
                ? `${className} has no students yet. Add them to the class, or choose students for the course.`
                : 'This course has no class. Choose its students one by one.'}
          {!canAdd && ' Ask an administrator to add them.'}
        </p>
        {canAdd && (
          <div className="row wrap">
            {n > 0 && (
              <button type="button" className="btn" disabled={busy} onClick={add}>
                {busy
                  ? 'Adding…'
                  : count > 0
                    ? `Add ${n === 1 ? 'them' : `all ${n}`}`
                    : `Add the ${students} of ${className}`}
              </button>
            )}
            {n === 0 && classId && (
              <Link className="btn secondary" href={`/academics/classes/${classId}`}>
                Open the class
              </Link>
            )}
            <Link className="btn secondary" href={`/courses/${courseId}`}>
              Choose students
            </Link>
          </div>
        )}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
