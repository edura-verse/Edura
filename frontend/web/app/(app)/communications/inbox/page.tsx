import Link from 'next/link';
import { apiGet, requireSession } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { ReadAloud } from '../../read-aloud';
import { PageHead, Pill } from '../../ui';

export const metadata = { title: 'Notifications' };

export default async function Inbox() {
  await requireSession();
  const rows =
    (await apiGet<
      {
        id: string;
        kind: string;
        title: string;
        body: string;
        link: string | null;
        read: boolean;
        at: string;
      }[]
    >('/communications/notifications')) ?? [];
  return (
    <div className="stack">
      <Link className="back-link" href="/dashboard">
        ← Back to home
      </Link>
      <PageHead
        title="Notifications"
        sub="Messages and alerts for you."
        actions={
          rows.some((r) => !r.read) ? (
            <ActionButton label="Mark all as read" endpoint="/communications/notifications/read" />
          ) : undefined
        }
      />
      {rows.length === 0 && <p className="empty-state card">You have no notifications.</p>}
      {rows.map((n) => (
        <section key={n.id} className="card card-body">
          <h3>
            {n.title} {!n.read && <Pill tone="warn">New</Pill>}
          </h3>
          <p>{n.body}</p>
          <p className="muted">
            {new Date(n.at).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })}{' '}
            {n.link && <Link href={n.link}>Open</Link>} <ReadAloud text={`${n.title}. ${n.body}`} />{' '}
            {!n.read && (
              <ActionButton
                label="Mark read"
                endpoint={`/communications/notifications/${n.id}/read`}
              />
            )}
          </p>
        </section>
      ))}
    </div>
  );
}
