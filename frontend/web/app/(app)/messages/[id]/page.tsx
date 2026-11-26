import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireSession } from '../../../../lib/session';
import { LiveRefresh } from '../../live-refresh';
import { PageHead } from '../../ui';
import { KeptNotice } from '../new-message';
import { Chat } from './chat';

export const metadata = { title: 'Conversation' };

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();
  const id = (await params).id;
  const t = await apiGet<{
    with: { id: string; name: string };
    canSend: boolean;
    messages: { id: string; mine: boolean; body: string; at: string }[];
  }>(`/messages/threads/${id}`);
  if (!t) notFound();
  return (
    <div className="stack narrow-page">
      <LiveRefresh seconds={8} />
      <div className="page-head">
        <p>
          <Link href="/messages">← All messages</Link>
        </p>
      </div>
      <PageHead title={t.with.name} />
      <KeptNotice />
      <Chat id={id} messages={t.messages} canSend={t.canSend} />
    </div>
  );
}
