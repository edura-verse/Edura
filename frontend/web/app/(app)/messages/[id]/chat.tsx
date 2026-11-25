'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { when } from '../../../../lib/quiz';

export function Chat({
  id,
  messages,
  canSend,
}: {
  id: string;
  messages: { id: string; mine: boolean; body: string; at: string }[];
  canSend: boolean;
}) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack quiz-form">
      <section className="card">
        <ul className="chat card-body" aria-live="polite">
          {messages.length === 0 && <li className="muted">No messages yet.</li>}
          {messages.map((m) => (
            <li key={m.id} className={m.mine ? 'bubble mine' : 'bubble'}>
              <span>{m.body}</span>
              <small className="muted">{when(m.at)}</small>
            </li>
          ))}
        </ul>
      </section>
      {!canSend && (
        <p className="notice">
          You can no longer send messages to this person, but you can still read this conversation.
        </p>
      )}
      {canSend && (
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            setErr(null);
            const { ok, data } = await send('POST', `/messages/threads/${id}/messages`, { body });
            if (ok) {
              setBody('');
              router.refresh();
            } else
              setErr(
                data.code === 'AUTHZ_PERMISSION_DENIED'
                  ? 'You can no longer send messages to this person, but you can still read this conversation.'
                  : messageFor(data.code as string | undefined),
              );
          }}
        >
          <input
            type="text"
            required
            maxLength={4000}
            aria-label="Your message"
            placeholder="Write a message…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <button type="submit" className="btn">
            Send
          </button>
        </form>
      )}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}
