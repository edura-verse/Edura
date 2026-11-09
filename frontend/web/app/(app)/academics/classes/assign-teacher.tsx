'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import './assign-teacher.css';

/** Assign, change or remove a class's teacher straight from the classes list. */
export function AssignTeacher({
  classId,
  className,
  current,
  teachers,
}: {
  classId: string;
  className: string;
  current: string | null;
  teachers: { userId: string; name: string }[];
}) {
  const router = useRouter();
  const [value, setValue] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: string) {
    const before = value;
    setValue(next);
    setBusy(true);
    setError(null);
    // The backend checks the permission and that the person is a teacher of this organization.
    const res = await send('PATCH', `/academics/classes/${classId}`, {
      classTeacherUserId: next || null,
    });
    setBusy(false);
    if (res.ok) router.refresh();
    else {
      setValue(before);
      setError(messageFor(res.data.code));
    }
  }

  return (
    <div className="assign-teacher">
      <select
        aria-label={`Class teacher for ${className}`}
        value={value}
        disabled={busy}
        className={value ? undefined : 'unassigned'}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">Not assigned</option>
        {teachers.map((t) => (
          <option key={t.userId} value={t.userId}>
            {t.name}
          </option>
        ))}
      </select>
      {error && (
        <span role="alert" className="hint error-text">
          {error}
        </span>
      )}
    </div>
  );
}
