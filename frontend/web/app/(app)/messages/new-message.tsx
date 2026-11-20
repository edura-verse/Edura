'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

interface R {
  id: string;
  name: string;
  kind: string;
}

/** Choose someone from the people you are allowed to write to, then say hello. */
export function NewMessage() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<R[]>([]);
  const [to, setTo] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/messages/recipients?q=${encodeURIComponent(q)}`, {
          credentials: 'same-origin',
        });
        setPeople(res.ok ? ((await res.json()) as R[]) : []);
      } catch {
        setPeople([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <form
      className="card quiz-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr(null);
        const { ok, data } = await send('POST', '/messages/threads', { toUserId: to, body });
        if (ok && typeof data.id === 'string') router.push(`/messages/${data.id}`);
        else
          setErr(
            data.code === 'AUTHZ_PERMISSION_DENIED'
              ? 'You cannot write to that person.'
              : messageFor(data.code as string | undefined),
          );
      }}
    >
      <div className="card-body stack-sm">
        <h2>New message</h2>
        <div className="grid-2">
          <label>
            Find someone
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Type a name"
            />
          </label>
          <label>
            To
            <select required value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.kind})
                </option>
              ))}
            </select>
          </label>
        </div>
        {people.length === 0 && (
          <p className="hint">
            You can write to the teachers and staff you work with, and to the families they teach.
          </p>
        )}
        <label>
          Message
          <textarea
            rows={3}
            required
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <div className="row">
          <button type="submit" className="btn" disabled={!to}>
            Send
          </button>
        </div>
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </div>
    </form>
  );
}
