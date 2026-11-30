import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireStudent } from '../../../../../lib/session';
import { Icon, Reward } from '../../../../icons';
import { Bar, PageHead } from '../../../ui';

export const metadata = { title: 'Topics' };

interface Topics {
  course: { id: string; name: string };
  topics: {
    id: string;
    title: string;
    levels: number;
    cleared: number;
    needsPractice: boolean;
    mastered: boolean;
  }[];
}

export default async function CourseTopicsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStudent();
  const d = await apiGet<Topics>(`/games/play/courses/${(await params).id}`);
  if (!d) notFound();
  return (
    <div className="stack">
      <p>
        <Link href="/play">← All subjects</Link>
      </p>
      <PageHead title={d.course.name} sub="Choose a topic to play." />
      {d.topics.length === 0 ? (
        <p className="empty-state card">No topics to play yet.</p>
      ) : (
        <div className="game-cards">
          {d.topics.map((t) => (
            <Link key={t.id} className="game-card" href={`/play/topic/${t.id}`}>
              <span className="game-card-emoji">
                {t.mastered ? (
                  <Reward size={40} />
                ) : (
                  <Icon name={t.needsPractice ? 'repeat' : 'play'} size={40} />
                )}
              </span>
              <strong>{t.title}</strong>
              <Bar percent={t.levels ? Math.round((100 * t.cleared) / t.levels) : 0} />
              <span className="muted">
                {t.mastered
                  ? 'Mastered'
                  : t.needsPractice
                    ? 'Practise again'
                    : `${t.cleared} of ${t.levels} levels`}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
