import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { MarksGrid } from './marks-grid';

export const metadata = { title: 'Marks' };

interface Detail {
  id: string;
  title: string;
  kind: string;
  totalMarks: number;
  published: boolean;
  course: { id: string; name: string };
  students: { studentUserId: string; name: string; marks: number | null; remarks: string | null }[];
}

export default async function AssessmentPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('assessments:read');
  const a = await apiGet<Detail>(`/assessments/${(await params).id}`);
  if (!a) notFound();
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/assessments">← All assessments</Link>
        </p>
        <h1>{a.title}</h1>
        <p>
          {a.course.name} · out of {a.totalMarks} ·{' '}
          <span className={a.published ? 'status ok' : 'status warn'}>
            {a.published ? 'Published' : 'Draft'}
          </span>
        </p>
      </div>
      <MarksGrid
        id={a.id}
        total={a.totalMarks}
        published={a.published}
        students={a.students}
        canManage={can(session, 'assessments:manage')}
      />
    </div>
  );
}
