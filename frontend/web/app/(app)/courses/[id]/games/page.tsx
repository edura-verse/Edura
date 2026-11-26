import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { GamesEditor, type Outline } from './games-editor';

export const metadata = { title: 'Games' };

export default async function CourseGamesPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('games:manage');
  const id = (await params).id;
  const [outline, course] = await Promise.all([
    apiGet<Outline>(`/games/courses/${id}`),
    apiGet<{ name: string }>(`/courses/${id}`),
  ]);
  if (!outline) notFound();
  return (
    <div className="stack">
      <p>
        <Link href={`/courses/${id}`}>← {course?.name ?? 'Course'}</Link>
      </p>
      <PageHead
        title="Play & Learn games"
        sub="Upload the course file. Main headings become topics, sub-headings become levels, and Edura makes questions only where the text makes the answer certain. Check them, fix anything, then publish each topic."
      />
      <GamesEditor courseId={id} outline={outline} canManage={can(session, 'games:manage')} />
    </div>
  );
}
