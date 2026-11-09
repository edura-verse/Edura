'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { CampusChoice } from '../../kit';

export function CourseForm({
  teachers,
  classes,
}: {
  teachers: { userId: string; name: string }[];
  classes: { id: string; name: string; sectionName: string }[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const teacher = String(f.get('teacher') ?? '');
    const { ok, data } = await send('POST', '/courses', {
      name: String(f.get('name') ?? ''),
      classId: String(f.get('classId') ?? ''),
      ...(String(f.get('code') ?? '').trim() ? { code: String(f.get('code')) } : {}),
      ...(teacher ? { teacherUserId: teacher } : {}),
      ...(f.get('campusId') ? { campusId: String(f.get('campusId')) } : {}),
    });
    setBusy(false);
    if (ok) router.replace(`/courses/${data.id}`);
    else setError(messageFor(data.code));
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <CampusChoice kind="one" />
      <label>
        Course name
        <input
          name="name"
          placeholder="e.g. Mathematics, Class 8"
          minLength={2}
          maxLength={100}
          required
        />
      </label>
      <label>
        Class
        <select name="classId" defaultValue="" required>
          <option value="" disabled>
            {classes.length ? 'Choose the class this course belongs to…' : 'No classes yet'}
          </option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.sectionName}
            </option>
          ))}
        </select>
        {classes.length === 0 && (
          <span className="hint">
            Create classes first on the <Link href="/academics/classes">Classes</Link> page.
          </span>
        )}
      </label>
      <label>
        Code <span className="hint">(optional)</span>
        <input name="code" placeholder="e.g. MATH-8" maxLength={20} />
      </label>
      <label>
        Teacher
        <select name="teacher" defaultValue="">
          <option value="">Assign later</option>
          {teachers.map((t) => (
            <option key={t.userId} value={t.userId}>
              {t.name}
            </option>
          ))}
        </select>
        <span className="hint">Add teachers first on the Staff page.</span>
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy || classes.length === 0}>
          {busy ? 'Creating…' : 'Create course'}
        </button>
        <Link className="btn secondary" href="/courses">
          Cancel
        </Link>
      </div>
    </form>
  );
}
