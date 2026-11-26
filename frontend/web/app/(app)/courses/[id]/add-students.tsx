'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { type FilterGroup, StudentPicker } from '../../student-picker';

interface Candidate {
  userId: string;
  name: string;
  username: string | null;
  classId: string | null;
  className: string | null;
  sectionName: string | null;
  gender: string | null;
  /** Already in this course: shown ticked and locked. */
  inCourse: boolean;
}

const COURSE: FilterGroup = {
  key: 'course',
  label: 'Course',
  of: (s) => (s.locked ? 'In this course' : 'Not in course'),
};

export function AddStudents({
  courseId,
  candidates,
}: {
  courseId: string;
  candidates: Candidate[];
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true);
    setError(null);
    const { ok, data } = await send('POST', `/courses/${courseId}/students`, {
      studentUserIds: [...picked],
    });
    setBusy(false);
    if (ok) {
      setPicked(new Set());
      router.refresh();
    } else setError(messageFor(data.code));
  }

  return (
    <section className="card">
      <header>
        <h2>Add students</h2>
      </header>
      {candidates.length === 0 ? (
        <p className="empty-state">
          No active students are waiting. Students appear here once their payment is approved.
        </p>
      ) : (
        <div className="card-body">
          <StudentPicker
            students={candidates.map((c) => ({ ...c, locked: c.inCourse }))}
            picked={picked}
            onPick={setPicked}
            groups={[COURSE]}
            lockedLabel="In course"
          />
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy || picked.size === 0}
              onClick={add}
            >
              {busy ? 'Adding…' : `Add ${picked.size || ''} selected`}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
