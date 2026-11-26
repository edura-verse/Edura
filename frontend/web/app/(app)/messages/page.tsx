import Link from 'next/link';
import { apiGet, requireSession } from '../../../lib/session';
import { LiveRefresh } from '../live-refresh';
import { PageHead } from '../ui';
import { KeptNotice, NewMessage } from './new-message';

export const metadata = { title: 'Messages' };

interface T {
  id: string;
  with: { id: string; name: string };
  last: string | null;
  lastAt: string | null;
  unread: number;
}

export default async function MessagesPage() {
  await requireSession();
  const threads = (await apiGet<T[]>('/messages/threads')) ?? [];
  return (
    <div className="stack narrow-page">
      <LiveRefresh seconds={15} />
      <PageHead
        title="Messages"
        sub="Private messages between you and the teachers, parents and staff you work with."
      />
      <KeptNotice />
      <NewMessage />
      {threads.length === 0 ? (
        <p className="empty-state card">No messages yet.</p>
      ) : (
        <section className="card">
          <ul className="plain-list card-body stack-sm">
            {threads.map((t) => (
              <li key={t.id} className="row quiz-meter">
                <Link href={`/messages/${t.id}`}>
                  <strong>{t.with.name}</strong>
                  <small className="block muted">{t.last}</small>
                </Link>
                {t.unread > 0 && <span className="status warn">{t.unread} new</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
