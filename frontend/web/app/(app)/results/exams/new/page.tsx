import Link from 'next/link';
import { redirect } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { ExamForm } from '../exam-form';

export const metadata = { title: 'Schedule an exam' };

/** Schedule an exam, step 2: the exam's details and papers for the class picked on Results. */
export default async function NewExamPage({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string }>;
}) {
  await requirePermission('results:manage');
  const { classId } = await searchParams;
  if (!classId) redirect('/results/exams');
  const [sessions, detail] = await Promise.all([
    apiGet<{ id: string; name: string; terms: { id: string; name: string }[] }[]>(
      '/academics/sessions',
    ),
    apiGet<{
      name: string;
      sectionName: string | null;
      sessionId: string | null;
      subjects: { subjectId: string; name: string }[];
    }>(`/academics/classes/${classId}`),
  ]);
  return (
    <div className="stack">
      <Link className="back-link" href="/results/exams">
        ← Back to Results
      </Link>
      <PageHead
        title="Schedule an exam"
        sub={detail ? [detail.name, detail.sectionName].filter(Boolean).join(' · ') : undefined}
      />
      {(sessions ?? []).length === 0 ? (
        <p className="notice">Create an academic session first.</p>
      ) : detail ? (
        <ExamForm
          classId={classId}
          sessions={sessions ?? []}
          subjects={detail.subjects}
          defaultSessionId={detail.sessionId}
        />
      ) : (
        <p role="alert" className="alert">
          That class could not be loaded. Go back and choose it again.
        </p>
      )}
    </div>
  );
}
