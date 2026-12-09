import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Lite, plain } from '../../../../../lib/markdown';
import { apiGet, requireStudent } from '../../../../../lib/session';
import { Media } from '../../../media';
import { ReadAloud } from '../../../read-aloud';
import { PageHead } from '../../../ui';
import { LessonActions } from './lesson-actions';

export const metadata = { title: 'Lesson' };

interface Lesson {
  node: { id: string; courseId: string; title: string; description: string | null };
  done: boolean;
  blocks: {
    id: string;
    kind: string;
    body: string | null;
    caption: string | null;
    fileId: string | null;
    quizId: string | null;
    quizTitle: string | null;
  }[];
}

export default async function LessonPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStudent();
  const l = await apiGet<Lesson>(`/content/mine/lessons/${(await params).id}`);
  if (!l) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href={`/learn/course/${l.node.courseId}`}>← Back to the course</Link>
        </p>
      </div>
      <PageHead
        title={l.node.title}
        sub={l.node.description ?? undefined}
        actions={
          <ReadAloud
            text={[
              l.node.title,
              l.node.description,
              ...l.blocks
                .filter((b) => b.kind === 'text' && b.body)
                .map((b) => plain(b.body ?? '')),
            ]
              .filter(Boolean)
              .join('\n')}
          />
        }
      />
      {l.blocks.map((b) => (
        <section key={b.id} className="card">
          <div className="card-body stack-sm">
            {b.kind === 'text' && b.body && <Lite text={b.body} />}
            {(b.kind === 'image' || b.kind === 'audio' || b.kind === 'pdf') && b.fileId && (
              <Media file={{ id: b.fileId, kind: b.kind }} caption={b.caption} />
            )}
            {b.kind === 'link' && b.body && (
              <p>
                <a href={b.body} target="_blank" rel="noopener noreferrer">
                  {b.caption || b.body}
                </a>
              </p>
            )}
            {b.kind === 'quiz' &&
              (b.quizId ? (
                <p>
                  <Link className="btn" href={`/quizzes/${b.quizId}`}>
                    Take the quiz{b.quizTitle ? `: ${b.quizTitle}` : ''}
                  </Link>
                </p>
              ) : (
                <p className="muted">
                  A quiz goes with this lesson. Your teacher has not opened it yet.
                </p>
              ))}
          </div>
        </section>
      ))}
      <LessonActions lessonId={l.node.id} done={l.done} courseId={l.node.courseId} />
    </div>
  );
}
