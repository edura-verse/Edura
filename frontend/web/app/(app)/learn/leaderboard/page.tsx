import Link from 'next/link';
import type { Profile } from '../../../../lib/learning';
import { apiGet, requireStudent } from '../../../../lib/session';
import { ClassBoard, type MyBoard } from '../../results/leaderboard/class-board';
import { PageHead } from '../../ui';

export const metadata = { title: 'Leaderboard' };

interface Board {
  top: { userId: string; name: string; points: number; rank: number; you: boolean }[];
  you: { rank: number; points: number } | null;
}

export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; id?: string; period?: string }>;
}) {
  await requireStudent();
  const q = await searchParams;
  const period = q.period === 'week' ? 'week' : 'all';
  const scope = q.scope === 'class' ? 'class' : q.scope === 'course' && q.id ? 'course' : 'campus';
  const me = await apiGet<Profile>('/learning/me');
  // My class: the class leaderboard (marks, attendance, homework), not learning points.
  const mine = scope === 'class' ? await apiGet<MyBoard>('/results/leaderboard/mine') : null;
  const board =
    scope === 'class'
      ? null
      : await apiGet<Board>(
          `/learning/leaderboard?scope=${scope}${scope === 'course' ? `&id=${q.id}` : ''}&period=${period}`,
        );
  const link = (s: string, id: string | undefined, p: string) =>
    `/learn/leaderboard?scope=${s}${id ? `&id=${id}` : ''}&period=${p}`;
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/learn">← My learning</Link>
        </p>
      </div>
      <PageHead
        title="Leaderboard"
        sub={
          scope === 'class'
            ? 'Your class, ranked by marks, attendance, homework and behaviour.'
            : 'Points from lessons, quizzes, revision and awards.'
        }
      />
      <div className="row">
        <Link
          className={scope === 'campus' ? 'btn small' : 'btn small secondary'}
          href={link('campus', undefined, period)}
        >
          My school
        </Link>
        <Link
          className={scope === 'class' ? 'btn small' : 'btn small secondary'}
          href={link('class', undefined, period)}
        >
          My class
        </Link>
        {me?.courses.map((c) => (
          <Link
            key={c.id}
            className={scope === 'course' && q.id === c.id ? 'btn small' : 'btn small secondary'}
            href={link('course', c.id, period)}
          >
            {c.name}
          </Link>
        ))}
        {scope !== 'class' && (
          <>
            <span className="muted">·</span>
            <Link
              className={period === 'all' ? 'btn small' : 'btn small secondary'}
              href={link(scope, q.id, 'all')}
            >
              All time
            </Link>
            <Link
              className={period === 'week' ? 'btn small' : 'btn small secondary'}
              href={link(scope, q.id, 'week')}
            >
              This week
            </Link>
          </>
        )}
      </div>
      {scope === 'class' ? (
        <ClassBoard b={mine} />
      ) : !board || board.top.length === 0 ? (
        <p className="empty-state card">No points yet. Finish a lesson to get on the board.</p>
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Student</th>
                  <th>Points</th>
                </tr>
              </thead>
              <tbody>
                {board.top.map((r) => (
                  <tr key={r.userId} className={r.you ? 'row-you' : undefined}>
                    <td>{r.rank}</td>
                    <td>
                      <strong>{r.name}</strong>
                      {r.you && <small className="block muted">you</small>}
                    </td>
                    <td>{r.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {board.you && !board.top.some((r) => r.you) && (
            <p className="hint card-body">
              You are number {board.you.rank} with {board.you.points} points.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
