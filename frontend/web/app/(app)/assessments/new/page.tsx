import { apiGet, requirePermission } from '../../../../lib/session';
import type { Generation } from '../../ai/ai-bits';
import { draftFrom } from '../../ai/quiz-draft';
import { AssessmentForm, type CourseOption } from './assessment-form';

export const metadata = { title: 'New assessment' };

export default async function NewAssessmentPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string; generation?: string }>;
}) {
  await requirePermission('assessments:manage');
  const courses = (await apiGet<CourseOption[]>('/courses')) ?? [];
  const { course, generation } = await searchParams;
  const draft = generation
    ? draftFrom(await apiGet<Generation>(`/ai-tools/generations/${generation}`))
    : null;
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>New assessment</h1>
        <p>
          {draft
            ? 'Choose the course. The questions from your AI draft open in the quiz builder next.'
            : 'You enter the marks next, and publish them when you are ready.'}
        </p>
      </div>
      <AssessmentForm courses={courses} initialCourse={course ?? ''} draft={draft} />
    </div>
  );
}
