'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { when } from '../../../../lib/quiz';
import { Icon } from '../../../icons';

interface Who {
  id: string;
  name: string;
  staff: boolean;
  you: boolean;
}
type Reacts = Record<string, { count: number; mine: boolean }>;
export interface Channel {
  channel: { id: string; title: string; course: string };
  moderator: boolean;
  posts: {
    id: string;
    title: string;
    body: string;
    at: string;
    author: Who;
    reactions: Reacts;
    replies: {
      id: string;
      body: string;
      at: string;
      accepted: boolean;
      author: Who;
      reactions: Reacts;
    }[];
  }[];
}
const KINDS = [
  ['like', 'Like'],
  ['helpful', 'Helpful'],
] as const;

function Name({ a }: { a: Who }) {
  return (
    <strong>
      {a.name}
      {a.staff && <span className="status"> teacher</span>}
      {a.you && <span className="muted"> (you)</span>}
    </strong>
  );
}

function Reactions({
  id,
  r,
  react,
}: {
  id: string;
  r: Reacts;
  react: (id: string, kind: string) => void;
}) {
  return (
    <span className="row">
      {KINDS.map(([k, label]) => (
        <button
          key={k}
          type="button"
          className="btn small secondary"
          aria-pressed={r[k]?.mine ?? false}
          onClick={() => react(id, k)}
        >
          {label} {r[k]?.count ? `· ${r[k]?.count}` : ''}
        </button>
      ))}
    </span>
  );
}

export function Thread({ channelId, c }: { channelId: string; c: Channel }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [reply, setReply] = useState<Record<string, string>>({});

  // Opening the channel marks it read.
  useEffect(() => {
    void send('POST', `/discussions/channels/${channelId}/read`);
  }, [channelId]);

  async function act(method: 'POST' | 'DELETE', path: string, payload?: unknown) {
    setErr(null);
    const { ok, data } = await send(method, path, payload);
    if (!ok) setErr(messageFor(data.code as string | undefined));
    else router.refresh();
    return ok;
  }
  const react = (id: string, kind: string) =>
    void act('POST', `/discussions/posts/${id}/react`, { kind });

  return (
    <div className="stack quiz-form">
      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act('POST', `/discussions/channels/${channelId}/posts`, { title, body })) {
            setTitle('');
            setBody('');
          }
        }}
      >
        <div className="card-body stack-sm">
          <h2>Start a topic</h2>
          <label>
            Title
            <input
              type="text"
              required
              minLength={2}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            Your question or idea
            <textarea
              rows={3}
              required
              maxLength={4000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          <div className="row">
            <button type="submit" className="btn">
              Post
            </button>
          </div>
        </div>
      </form>

      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      {c.posts.length === 0 && (
        <p className="empty-state card">No topics yet. Be the first to ask something.</p>
      )}

      {c.posts.map((p) => (
        <article key={p.id} className="card">
          <div className="card-body stack-sm">
            <header className="quiz-qhead">
              <h2>{p.title}</h2>
              <span className="muted">{when(p.at)}</span>
            </header>
            <p className="quiz-passage">
              <Name a={p.author} /> wrote:{'\n'}
              {p.body}
            </p>
            <div className="row">
              <Reactions id={p.id} r={p.reactions} react={react} />
              {(p.author.you || c.moderator) && (
                <button
                  type="button"
                  className="btn small secondary danger-text"
                  onClick={() =>
                    window.confirm('Delete this topic and its replies?') &&
                    act('DELETE', `/discussions/posts/${p.id}`)
                  }
                >
                  Delete
                </button>
              )}
            </div>

            {p.replies.map((r) => (
              <div key={r.id} className={r.accepted ? 'reply accepted' : 'reply'}>
                {r.accepted && (
                  <p className="status ok level-title">
                    <Icon name="check" size={16} /> Accepted answer
                  </p>
                )}
                <p className="quiz-passage">
                  <Name a={r.author} /> · <span className="muted">{when(r.at)}</span>
                  {'\n'}
                  {r.body}
                </p>
                <div className="row">
                  <Reactions id={r.id} r={r.reactions} react={react} />
                  {(p.author.you || c.moderator) && (
                    <button
                      type="button"
                      className="btn small secondary"
                      onClick={() => act('POST', `/discussions/posts/${r.id}/accept`)}
                    >
                      {r.accepted ? 'Not the answer' : 'Mark as the answer'}
                    </button>
                  )}
                  {(r.author.you || c.moderator) && (
                    <button
                      type="button"
                      className="btn small secondary danger-text"
                      onClick={() =>
                        window.confirm('Delete this reply?') &&
                        act('DELETE', `/discussions/posts/${r.id}`)
                      }
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}

            <form
              className="row"
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await act('POST', `/discussions/channels/${channelId}/posts`, {
                    parentId: p.id,
                    body: reply[p.id],
                  })
                )
                  setReply({ ...reply, [p.id]: '' });
              }}
            >
              <input
                type="text"
                required
                maxLength={4000}
                aria-label={`Reply to ${p.title}`}
                placeholder="Write a reply…"
                value={reply[p.id] ?? ''}
                onChange={(e) => setReply({ ...reply, [p.id]: e.target.value })}
              />
              <button type="submit" className="btn small">
                Reply
              </button>
            </form>
          </div>
        </article>
      ))}
    </div>
  );
}
