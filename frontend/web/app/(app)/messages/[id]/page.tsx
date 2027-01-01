import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireSession } from '../../../../lib/session';
import { Icon } from '../../../icons';
import { LiveRefresh } from '../../live-refresh';
import { Avatar, type ChatFile, clock, dayLabel, type ThreadRow, withTimes } from '../bits';
import s from '../messages.module.css';
import { Shell } from '../shell';
import { Chat, Typing } from './chat';

export const metadata = { title: 'Conversation' };

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();
  const id = (await params).id;
  const t = await apiGet<{
    with: { id: string; name: string };
    canSend: boolean;
    messages: {
      id: string;
      mine: boolean;
      body: string;
      at: string;
      status?: 'sent' | 'delivered' | 'read';
      file?: ChatFile;
    }[];
  }>(`/messages/threads/${id}`);
  if (!t) notFound();
  // After opening the thread, so its unread count is already cleared.
  const threads = (await apiGet<ThreadRow[]>('/messages/threads')) ?? [];
  return (
    <>
      <LiveRefresh seconds={8} />
      <Shell threads={withTimes(threads)} activeId={id}>
        <header className={s.bar}>
          <Link href="/messages" className={`${s.iconBtn} ${s.back}`} aria-label="All messages">
            <span className={s.flip}>
              <Icon name="arrow" />
            </span>
          </Link>
          <Avatar name={t.with.name} small />
          <div className={s.who}>
            <h2>{t.with.name}</h2>
            <Typing id={id} />
          </div>
        </header>
        <Chat
          id={id}
          canSend={t.canSend}
          messages={t.messages.map((m) => ({ ...m, time: clock(m.at), day: dayLabel(m.at) }))}
        />
      </Shell>
    </>
  );
}
