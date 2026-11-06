import { apiGet, requirePermission } from '../../../../lib/session';
import { AssessmentForm } from './assessment-form';

export const metadata = { title: 'New assessment' };

export default async function NewAssessmentPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string }>;
}) {
  await requirePermission('assessments:manage');
  const courses = (await apiGet<{ id: string; name: string }[]>('/courses')) ?? [];
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <h1>New assessment</h1>
        <p>You enter the marks next, and publish them when you are ready.</p>
      </div>
      <AssessmentForm courses={courses} initialCourse={(await searchParams).course ?? ''} />
    </div>
  );
}
