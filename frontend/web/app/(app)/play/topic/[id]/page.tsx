import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireStudent } from '../../../../../lib/session';
import { Icon, Stars } from '../../../../icons';
import { PageHead } from '../../../ui';
import { StartButton } from './start-button';

export const metadata = { title: 'Levels' };

export interface Game {
  id: string;
  name: string;
  emoji: string;
  about: string;
}
interface TopicMap {
  topic: { id: string; title: string; courseId: string; course: string };
  games: Game[];
  levels: {
    id: string;
    title: string;
    games: string[];
    stars: number;
    cleared: boolean;
    needsPractice: boolean;
    locked: boolean;
  }[];
  quiz: {
    open: boolean;
    attempts: number;
    best: number | null;
    last: number | null;
    mastered: boolean;
  };
}

/** The level map: levels in order with stars and locks, each level's games, then the quiz. */
export default async function TopicPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStudent();
  const m = await apiGet<TopicMap>(`/games/play/topics/${(await params).id}`);
  if (!m) notFound();
  const game = (id: string) => m.games.find((g) => g.id === id);
  return (
    <div className="stack">
      <p>
        <Link href={`/play/course/${m.topic.courseId}`}>← {m.topic.course}</Link>
      </p>
      <PageHead
        title={m.topic.title}
        sub={
          m.quiz.mastered ? 'You have mastered this topic' : 'Clear each level, then take the quiz.'
        }
      />
      {!m.quiz.mastered && (
        <div className="row">
          <StartButton
            path={`/games/play/topics/${m.topic.id}/next`}
            label="Keep going"
            title="Opens the next thing to play in this topic"
            doneHref={`/play/topic/${m.topic.id}`}
          />
        </div>
      )}
      <ol className="level-path">
        {m.levels.map((l, i) => (
          <li
            key={l.id}
            className={`level-step${l.locked ? ' locked' : ''}${l.needsPractice ? ' practice' : ''}`}
          >
            <div className="row">
              <strong className="level-title">
                <Icon
                  name={
                    l.locked
                      ? 'lock'
                      : l.cleared && !l.needsPractice
                        ? 'check'
                        : l.needsPractice
                          ? 'repeat'
                          : 'play'
                  }
                  size={18}
                />
                Level {i + 1}: {l.title}
              </strong>
              <Stars n={l.stars} />
            </div>
            {l.needsPractice && (
              <p className="muted">The quiz showed this needs more practice. Play a game again.</p>
            )}
            {l.locked ? (
              <p className="muted">Clear the level before to open this one.</p>
            ) : (
              <div className="game-picks">
                {l.games.map((g) => (
                  <StartButton
                    key={g}
                    path={`/games/play/levels/${l.id}/start`}
                    body={{ game: g }}
                    label={game(g)?.name ?? g}
                    title={game(g)?.about}
                  />
                ))}
              </div>
            )}
          </li>
        ))}
        <li className={`level-step quiz${m.quiz.open ? '' : ' locked'}`}>
          <strong className="level-title">
            <Icon name={m.quiz.open ? 'clipboard' : 'lock'} size={18} />
            Final quiz
          </strong>
          {m.quiz.last !== null && (
            <p className="muted">
              Last score {m.quiz.last}% · best {m.quiz.best}% · you need 75% to master the topic.
            </p>
          )}
          {m.quiz.open ? (
            <StartButton path={`/games/play/topics/${m.topic.id}/quiz`} label="Start the quiz" />
          ) : (
            <p className="muted">Clear every level to open the quiz.</p>
          )}
        </li>
      </ol>
    </div>
  );
}
