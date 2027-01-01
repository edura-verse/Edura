'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { courseClass } from '../../../../lib/format';
import { DateInput } from '../../../date-input';
import type { QuizDraft } from '../../ai/quiz-draft';

export interface CourseOption {
  id: string;
  name: string;
  classId: string | null;
  className: string | null;
  sectionName: string | null;
}
const NO_CLASS = 'none';

export function AssessmentForm({
  courses,
  initialCourse,
  draft,
}: {
  courses: CourseOption[];
  initialCourse: string;
  /** An AI test draft this assessment is being made for. */
  draft?: QuizDraft | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The class is chosen first: the same subject is a different course in each class.
  const classes = [
    ...new Map(courses.map((c) => [c.classId ?? NO_CLASS, courseClass(c) || 'No class'])),
  ].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  const first = courses.find((c) => c.id === initialCourse);
  const [classId, setClassId] = useState(
    first ? (first.classId ?? NO_CLASS) : classes.length === 1 ? (classes[0]?.[0] ?? '') : '',
  );
  const inClass = courses.filter((c) => (c.classId ?? NO_CLASS) === classId);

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
    if (ok)
      router.replace(
        draft ? `/assessments/${data.id}/quiz?generation=${draft.id}` : `/assessments/${data.id}`,
      );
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
        Class
        <select value={classId} onChange={(e) => setClassId(e.target.value)} required>
          <option value="" disabled>
            Choose a class
          </option>
          {classes.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Course
        <select
          key={classId}
          name="course"
          defaultValue={inClass.some((c) => c.id === initialCourse) ? initialCourse : ''}
          disabled={!classId}
          required
        >
          <option value="" disabled>
            {classId ? 'Choose a course' : 'Choose a class first'}
          </option>
          {inClass.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Title
        <input
          name="title"
          placeholder="e.g. Unit test 1"
          defaultValue={draft?.title}
          minLength={2}
          maxLength={120}
          required
        />
      </label>
      <label>
        Type
        <select name="kind" defaultValue={draft ? 'quiz' : 'test'}>
          {!draft && <option value="assignment">Assignment</option>}
          <option value="quiz">Quiz</option>
          <option value="test">Test</option>
          {!draft && <option value="exam">Exam</option>}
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
          defaultValue={draft?.totalMarks ?? 100}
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
          {busy ? 'Creating…' : draft ? 'Create and add the questions' : 'Create and enter marks'}
        </button>
        <Link className="btn secondary" href="/assessments">
          Cancel
        </Link>
      </div>
    </form>
  );
}
