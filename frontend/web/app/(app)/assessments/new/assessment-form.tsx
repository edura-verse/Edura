'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { DateInput } from '../../../date-input';

export function AssessmentForm({
  courses,
  initialCourse,
}: {
  courses: { id: string; name: string }[];
  initialCourse: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const due = String(f.get('due') ?? '');
    const { ok, data } = await send('POST', '/assessments', {
      courseId: String(f.get('course') ?? ''),
      title: String(f.get('title') ?? ''),
      kind: String(f.get('kind') ?? ''),
      totalMarks: Number(f.get('total')),
      ...(due ? { dueOn: due } : {}),
    });
    setBusy(false);
    if (ok) router.replace(`/assessments/${data.id}`);
    else setError(messageFor(data.code));
  }

  if (courses.length === 0) {
    return (
      <p className="empty-state card">You need a course first, to attach the assessment to.</p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Course
        <select name="course" defaultValue={initialCourse} required>
          <option value="" disabled>
            Choose a course
          </option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Title
        <input name="title" placeholder="e.g. Unit test 1" minLength={2} maxLength={120} required />
      </label>
      <label>
        Type
        <select name="kind" defaultValue="test">
          <option value="assignment">Assignment</option>
          <option value="quiz">Quiz</option>
          <option value="test">Test</option>
          <option value="exam">Exam</option>
        </select>
      </label>
      <label>
        Total marks
        <input
          name="total"
          type="number"
          min={1}
          max={10000}
          step={1}
          defaultValue={100}
          required
        />
      </label>
      <label>
        Due or held on <span className="hint">(optional)</span>
        <DateInput name="due" />
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Creating…' : 'Create and enter marks'}
        </button>
        <Link className="btn secondary" href="/assessments">
          Cancel
        </Link>
      </div>
    </form>
  );
}
