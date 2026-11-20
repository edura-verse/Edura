import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { OutlineEditor, type TreeData } from './outline-editor';

export const metadata = { title: 'Course content' };

export default async function ContentPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('assessments:read');
  const id = (await params).id;
  const data = await apiGet<TreeData>(`/content/courses/${id}`);
  if (!data) notFound();
  const library =
    (await apiGet<{ id: string; name: string; teacher: string | null; lessons: number }[]>(
      '/content/library',
    )) ?? [];
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href={`/courses/${id}`}>← {data.course.name}</Link>
        </p>
      </div>
      <PageHead
        title="Course content"
        sub="Chapters, sections and lessons. Students see only what is published and open."
        actions={
          <Link className="btn secondary" href={`/courses/${id}/analytics`}>
            Course analytics
          </Link>
        }
      />
      <OutlineEditor
        courseId={id}
        data={data}
        library={library.filter((c) => c.id !== id)}
        canManage={can(session, 'assessments:manage')}
      />
    </div>
  );
}
