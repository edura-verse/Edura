import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../../lib/session';
import { PageHead } from '../../../../ui';
import { MarkForm, type Review } from './mark-form';

export const metadata = { title: 'Mark attempt' };

export default async function ReviewPage({
  params,
}: {
  params: Promise<{ id: string; attemptId: string }>;
}) {
  const session = await requirePermission('assessments:read');
  const { id, attemptId } = await params;
  const r = await apiGet<Review>(`/quizzes/attempts/${attemptId}`);
  if (!r) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href={`/assessments/${id}/attempts`}>← All attempts</Link>
        </p>
      </div>
      <PageHead
        title={r.student.name}
        sub={`${r.assessment.title} · attempt ${r.attempt.attemptNo} · out of ${r.assessment.totalMarks}`}
      />
      <MarkForm review={r} canMark={can(session, 'assessments:manage')} />
    </div>
  );
}
