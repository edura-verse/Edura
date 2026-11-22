import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../../../lib/session';
import { PageHead } from '../../../../../ui';
import { type BlockData, BlockEditor } from './block-editor';

export const metadata = { title: 'Edit lesson' };

export default async function LessonEditorPage({
  params,
}: {
  params: Promise<{ id: string; nodeId: string }>;
}) {
  await requirePermission('assessments:manage');
  const { id, nodeId } = await params;
  const l = await apiGet<{ node: { id: string; title: string }; blocks: BlockData[] }>(
    `/content/nodes/${nodeId}`,
  );
  if (!l) notFound();
  const quizzes = (
    (await apiGet<{ id: string; title: string; kind: string; courseId: string }[]>(
      '/assessments',
    )) ?? []
  ).filter((a) => a.courseId === id && (a.kind === 'quiz' || a.kind === 'test'));
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href={`/courses/${id}/content`}>← Course content</Link>
        </p>
      </div>
      <PageHead
        title={l.node.title}
        sub="Build the lesson from parts: text, pictures, audio, a PDF, a link, or a quiz."
      />
      <BlockEditor nodeId={nodeId} initial={l.blocks} quizzes={quizzes} />
    </div>
  );
}
