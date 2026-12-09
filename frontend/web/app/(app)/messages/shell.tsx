'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { Icon } from '../../icons';
import { Chat } from './[id]/chat';
import { Avatar, type ThreadRow } from './bits';
import s from './messages.module.css';
import { NewMessage, type Person } from './new-message';

/** WhatsApp-style two panes: chat list on the left, the open chat (or a welcome) on the right. */
export function Shell({
  threads,
  activeId,
  children,
}: {
  threads: (ThreadRow & { time: string })[];
  activeId?: string;
  children: ReactNode;
}) {
  const [q, setQ] = useState('');
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState<Person | null>(null);
  const router = useRouter();
  // A chat was opened (or just created from a draft): back to the chat list, like WhatsApp.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the open chat changes
  useEffect(() => {
    setDraft(null);
    setComposing(false);
  }, [activeId]);
  // Someone you already talk to opens that chat; anyone else gets an empty one to type into.
  const pick = (p: Person) => {
    const known = threads.find((t) => t.with.id === p.id);
    if (known) router.push(`/messages/${known.id}`);
    else setDraft(p);
  };
  const needle = q.trim().toLowerCase();
  const shown = threads.filter((t) => t.with.name.toLowerCase().includes(needle));

  return (
    <div className={s.shell} data-open={activeId || draft ? 'true' : 'false'}>
      <h1 className="sr-only">Messages</h1>
      <aside className={s.side} aria-label="Chats">
        {composing ? (
          <NewMessage
            onBack={() => {
              setComposing(false);
              setDraft(null);
            }}
            onPick={pick}
            picked={draft?.id}
          />
        ) : (
          <>
            <header className={s.bar}>
              <h2>Chats</h2>
              <button type="button" className={s.newBtn} onClick={() => setComposing(true)}>
                <Icon name="plus" size={16} /> New message
              </button>
            </header>
            <div className={s.search}>
              <label>
                <Icon name="search" size={16} />
                <input
                  type="search"
                  placeholder="Search chats"
                  aria-label="Search chats"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
            </div>
            <ul className={s.list}>
              {shown.length === 0 && (
                <li className={s.emptyList}>
                  {threads.length ? 'No chats match.' : 'No messages yet.'}
                </li>
              )}
              {shown.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/messages/${t.id}`}
                    className={s.item}
                    aria-current={t.id === activeId ? 'page' : undefined}
                  >
                    <Avatar name={t.with.name} />
                    <span className={s.itemText}>
                      <span className={s.name}>{t.with.name}</span>
                      <span className={t.unread ? `${s.time} ${s.unreadTime}` : s.time}>
                        {t.time}
                      </span>
                      <span className={s.preview}>{t.last}</span>
                      {t.unread > 0 ? (
                        <span className={s.badge}>
                          {t.unread}
                          <span className="sr-only"> new</span>
                        </span>
                      ) : (
                        <span />
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
      <section className={s.main}>
        {draft ? (
          <>
            <header className={s.bar}>
              <button
                type="button"
                className={`${s.iconBtn} ${s.back}`}
                onClick={() => setDraft(null)}
                aria-label="Back to people"
              >
                <span className={s.flip}>
                  <Icon name="arrow" />
                </span>
              </button>
              <Avatar name={draft.name} small />
              <h2>{draft.name}</h2>
            </header>
            <Chat key={draft.id} to={draft.id} messages={[]} canSend />
          </>
        ) : (
          children
        )}
      </section>
    </div>
  );
}
