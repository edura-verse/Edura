import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../../lib/session';
import { PageHead } from '../../../../ui';
import { MarksGrid } from './grid';

export const metadata = { title: 'Marks' };

export default async function MarksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ subjectId?: string }>;
}) {
  const { id } = await params;
  const { subjectId } = await searchParams;
  const s = await requirePermission('results:read');
  if (!subjectId) notFound();
  const sheet = await apiGet<{
    status: string;
    maxMarks: number;
    passMarks: number;
    students: {
      studentUserId: string;
      name: string;
      rollNo: string | null;
      marks: number | null;
      absent: boolean;
    }[];
  }>(`/results/exams/${id}/sheet?subjectId=${subjectId}`);
  if (!sheet) notFound();
  return (
    <div className="stack">
      <PageHead
        title="Marks"
        sub={`Maximum ${sheet.maxMarks}, passing ${sheet.passMarks}.`}
        actions={
          <Link className="btn secondary" href={`/results/exams/${id}`}>
            Back
          </Link>
        }
      />
      <MarksGrid
        examId={id}
        subjectId={subjectId}
        rows={sheet.students}
        maxMarks={sheet.maxMarks}
        editable={sheet.status === 'draft' && can(s, 'results:enter')}
      />
    </div>
  );
}
