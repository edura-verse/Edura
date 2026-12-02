'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { Icon } from '../../../icons';
import { LIVE_EVENT, type LiveEvent } from '../../live-refresh';
import { Composer } from '../attach';
import { Attachment, type ChatFile, KEPT, type Status, Ticks } from '../bits';
import s from '../messages.module.css';

/** An open chat. With `to` instead of `id` it is a new chat: the first message creates it. */
export function Chat({
  id,
  to,
  messages,
  canSend,
}: {
  id?: string;
  to?: string;
  messages: {
    id: string;
    mine: boolean;
    body: string;
    time: string;
    day: string;
    status?: Status;
    file?: ChatFile;
  }[];
  canSend: boolean;
}) {
  const wall = useRef<HTMLUListElement>(null);

  // Open at the newest message, and follow new ones as they arrive.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the count changes
  useEffect(() => {
    if (wall.current) wall.current.scrollTop = wall.current.scrollHeight;
  }, [messages.length]);

  return (
    <>
      <ul className={s.wall} ref={wall} aria-live="polite">
        <li className={s.system}>
          <Icon name="lock" size={12} /> {KEPT}
        </li>
        {messages.length === 0 && (
          <li className={s.day}>{id ? 'No messages yet.' : 'Say hello to start the chat.'}</li>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || prev.day !== m.day;
          const tail = newDay || prev.mine !== m.mine;
          return (
            <Fragment key={m.id}>
              {newDay && <li className={s.day}>{m.day}</li>}
              <li
                className={[
                  s.bubble,
                  m.mine && s.mine,
                  tail && s.tail,
                  (m.file?.kind === 'image' || m.file?.kind === 'video') && s.media,
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {m.file && <Attachment file={m.file} />}
                {m.body && <span className={m.file ? s.caption : undefined}>{m.body}</span>}
                <span className={s.meta}>
                  {m.time}
                  {m.status && <Ticks status={m.status} />}
                </span>
              </li>
            </Fragment>
          );
        })}
      </ul>
      {canSend ? (
        <Composer id={id} to={to} />
      ) : (
        <p className={s.closed}>
          You can no longer send messages to this person, but you can still read this conversation.
        </p>
      )}
    </>
  );
}

/** "typing…" under the other person's name while they write in this chat. */
export function Typing({ id }: { id: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let off: ReturnType<typeof setTimeout> | undefined;
    const hear = (ev: Event) => {
      const e = (ev as CustomEvent<LiveEvent>).detail;
      if (e.threadId !== id) return;
      clearTimeout(off);
      setOn(Boolean(e.typing)); // their message arrived: stop at once
      if (e.typing) off = setTimeout(() => setOn(false), 4000);
    };
    window.addEventListener(LIVE_EVENT, hear);
    return () => {
      window.removeEventListener(LIVE_EVENT, hear);
      clearTimeout(off);
    };
  }, [id]);
  return on ? <small className={s.typing}>typing…</small> : null;
}
