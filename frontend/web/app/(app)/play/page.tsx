import Link from 'next/link';
import { courseLabel } from '../../../lib/format';
import { apiGet, can, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { PageHead } from '../ui';
import { ClassPicker } from './class-picker';

export const metadata = { title: 'Play & Learn' };

/** Students: their courses with games. Teachers: their courses, each with its games page. */
export default async function PlayPage() {
  const session = await requireSession();
  if (session.roles.includes('student')) {
    const courses =
      (await apiGet<{ id: string; name: string; topics: number }[]>('/games/play')) ?? [];
    return (
      <div className="stack">
        <PageHead
          title="Play & Learn"
          sub="Pick a subject, then a topic, and play your way through the levels"
        />
        {courses.length === 0 ? (
          <p className="empty-state card">No games yet. Your teachers will add them soon.</p>
        ) : (
          <div className="game-cards">
            {courses.map((c) => (
              <Link key={c.id} className="game-card" href={`/play/course/${c.id}`}>
                <span className="game-card-emoji">
                  <Icon name="book" />
                </span>
                <strong>{c.name}</strong>
                <span className="muted">
                  {c.topics} topic{c.topics === 1 ? '' : 's'}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (!can(session, 'games:manage') && !can(session, 'settings:manage'))
    return <p className="empty-state card">Play & Learn is for students and their teachers.</p>;
  const [courses, classes] = await Promise.all([
    can(session, 'games:manage')
      ? apiGet<
          { id: string; name: string; className: string | null; sectionName: string | null }[]
        >('/courses').then((r) => r ?? [])
      : Promise.resolve([]),
    can(session, 'settings:manage')
      ? apiGet<{ names: string[]; chosen: string[] }>('/games/classes')
      : Promise.resolve(null),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Play & Learn"
        sub="Upload a course file (PDF, Word or PowerPoint). Edura reads it into topics, levels and games for your students to play."
      />
      {can(session, 'settings:manage') && (
        <ClassPicker names={classes?.names ?? null} chosen={classes?.chosen ?? []} />
      )}
      <section className="card">
        <ul className="plain-list card-body stack-sm">
          {courses.length === 0 && <li className="muted">You have no courses yet.</li>}
          {courses.map((c) => (
            <li key={c.id} className="row">
              <Link href={`/courses/${c.id}/games`}>{courseLabel(c)}</Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
