import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireStudent } from '../../../../../lib/session';
import { Icon } from '../../../../icons';
import { PageHead } from '../../../ui';

export const metadata = { title: 'Course' };

interface Node {
  id: string;
  parentId: string | null;
  kind: 'chapter' | 'section' | 'lesson';
  title: string;
  description: string | null;
  done: boolean;
}
interface Outline {
  course: { id: string; name: string };
  progress: { done: number; total: number };
  nodes: Node[];
}

function Tree({ nodes, parent, depth }: { nodes: Node[]; parent: string | null; depth: number }) {
  const kids = nodes.filter((n) => n.parentId === parent);
  if (!kids.length) return null;
  return (
    <ul className={depth ? 'lesson-tree nested' : 'lesson-tree'}>
      {kids.map((n) => (
        <li key={n.id}>
          {n.kind === 'lesson' ? (
            <Link className="lesson-link" href={`/learn/lesson/${n.id}`}>
              <Icon name={n.done ? 'check' : 'circle'} size={16} /> {n.title}
              {n.done && <span className="sr-only"> (finished)</span>}
            </Link>
          ) : (
            <>
              <strong className={n.kind === 'chapter' ? 'lesson-chapter' : ''}>{n.title}</strong>
              {n.description && <small className="block muted">{n.description}</small>}
              <Tree nodes={nodes} parent={n.id} depth={depth + 1} />
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  await requireStudent();
  const o = await apiGet<Outline>(`/content/mine/courses/${(await params).id}`);
  if (!o) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/learn">← My learning</Link>
        </p>
      </div>
      <PageHead
        title={o.course.name}
        sub={`${o.progress.done} of ${o.progress.total} lessons finished`}
      />
      {o.nodes.length === 0 ? (
        <p className="empty-state card">Your teacher has not published any lessons yet.</p>
      ) : (
        <section className="card">
          <div className="card-body">
            <Tree nodes={o.nodes} parent={null} depth={0} />
          </div>
        </section>
      )}
    </div>
  );
}
