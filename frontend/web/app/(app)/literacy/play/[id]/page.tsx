import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireStudent } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { ResultView, type Review } from '../../result-view';
import { Play, type Q } from './play';

export const metadata = { title: 'Activity' };

type S =
  | { completed: false; activity: string; level: number; questions: Q[] }
  | {
      completed: true;
      activity: string;
      level: number;
      score: number;
      total: number;
      review: Review[];
    };

export default async function PlayPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStudent();
  const id = (await params).id;
  const s = await apiGet<S>(`/literacy/sessions/${id}`);
  if (!s) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/literacy">← All activities</Link>
        </p>
      </div>
      <PageHead title={s.completed ? 'Your result' : 'Let’s play!'} sub={`Level ${s.level}`} />
      {s.completed ? (
        <ResultView score={s.score} total={s.total} review={s.review} />
      ) : (
        <Play id={id} questions={s.questions} />
      )}
    </div>
  );
}
