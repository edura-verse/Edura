import Link from 'next/link';
import { courseLabel } from '../../../lib/format';
import { apiGet, can, forbiddenUnless, requireSession } from '../../../lib/session';
import { AutoRefresh } from '../auto-refresh';
import { PageHead } from '../ui';
import { NewChannel } from './new-channel';

export const metadata = { title: 'Discussions' };

interface C {
  id: string;
  title: string;
  course: string;
  courseId: string;
  unread: number;
  posts: number;
}

export default async function DiscussionsPage() {
  const session = await requireSession();
  forbiddenUnless(session.roles.includes('student') || can(session, 'assessments:read'));
  const channels = (await apiGet<C[]>('/discussions/channels')) ?? [];
  const courses = can(session, 'assessments:manage')
    ? (
        (await apiGet<
          { id: string; name: string; className: string | null; sectionName: string | null }[]
        >('/courses')) ?? []
      ).map((c) => ({
        id: c.id,
        name: courseLabel(c),
      }))
    : [];
  return (
    <div className="stack">
      <AutoRefresh seconds={20} />
      <PageHead title="Discussions" sub="Ask questions and help each other, inside your courses." />
      {courses.length > 0 && <NewChannel courses={courses} />}
      {channels.length === 0 ? (
        <p className="empty-state card">
          No discussions yet. They appear for every course you are in.
        </p>
      ) : (
        <section className="card">
          <ul className="plain-list card-body stack-sm">
            {channels.map((c) => (
              <li key={c.id} className="row quiz-meter">
                <Link href={`/discussions/${c.id}`}>
                  <strong>{c.course}</strong> · {c.title}
                </Link>
                <span className="muted">
                  {c.posts} post{c.posts === 1 ? '' : 's'}
                </span>
                {c.unread > 0 && <span className="status warn">{c.unread} new</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
