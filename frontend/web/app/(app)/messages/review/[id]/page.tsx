import Link from 'next/link';
import { notFound } from 'next/navigation';
import { when } from '../../../../../lib/quiz';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { Attachment, type ChatFile } from '../../bits';

export const metadata = { title: 'Review chat' };

/** Super admin: one whole conversation, read-only. Opening it is recorded in the audit log. */
export default async function ReviewChat({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('settings:manage');
  const t = await apiGet<{
    people: { id: string; name: string }[];
    messages: { id: string; sender: string; body: string; at: string; file?: ChatFile }[];
  }>(`/messages/review/${(await params).id}`);
  if (!t) notFound();
  const name = new Map(t.people.map((p) => [p.id, p.name]));
  const first = t.people[0]?.id;
  return (
    <div className="stack narrow-page">
      <Link className="back-link" href="/messages/review">
        ← Review chats
      </Link>
      <PageHead
        title={t.people.map((p) => p.name).join(' and ')}
        sub="Read-only. Opening it does not mark it read for the people in it, and is recorded in the audit log."
      />
      <section className="card">
        <ul className="chat card-body">
          {t.messages.length === 0 && <li className="muted">No messages.</li>}
          {t.messages.map((m) => (
            <li key={m.id} className={m.sender === first ? 'bubble' : 'bubble mine'}>
              <strong>{name.get(m.sender) ?? 'Someone'}</strong>
              {m.file && <Attachment file={m.file} base="/api/messages/review/files" />}
              {m.body && <span>{m.body}</span>}
              <small className="muted">{when(m.at)}</small>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
