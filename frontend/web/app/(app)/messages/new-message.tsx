'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

interface R {
  id: string;
  name: string;
  kind: string;
}
interface Options {
  roles: { id: string; name: string }[];
  campuses: { id: string; name: string }[];
}

/** Owner decision 2026-11-25: people are told their chats are kept and may be reviewed. */
export const KeptNotice = () => (
  <p className="hint">Messages are kept and may be reviewed by your school's administration.</p>
);

/**
 * Choose someone from the people you are allowed to write to, then say hello. The Owner and
 * administrators can also write to everyone with a role; each person gets their own private chat.
 */
export function NewMessage() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<R[]>([]);
  const [opts, setOpts] = useState<Options>({ roles: [], campuses: [] });
  const [toRole, setToRole] = useState(false);
  const [to, setTo] = useState('');
  const [roleId, setRoleId] = useState('');
  const [campusId, setCampusId] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/messages/broadcast/options', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((o: Options | null) => o && setOpts(o))
      .catch(() => undefined);
  }, []);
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

  const fail = (code: unknown) =>
    setErr(
      code === 'AUTHZ_PERMISSION_DENIED'
        ? 'You cannot write to that person.'
        : code === 'CAMPUS_NOT_ALLOWED'
          ? 'You can only write to people on your own campus.'
          : messageFor(code as string | undefined),
    );

  return (
    <form
      className="card quiz-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr(null);
        setDone(null);
        if (toRole) {
          const { ok, data } = await send('POST', '/messages/broadcast', {
            roleId,
            ...(campusId ? { campusId } : {}),
            body,
          });
          if (!ok) return fail(data.code);
          setBody('');
          setDone(`Sent to ${data.sent} ${data.sent === 1 ? 'person' : 'people'}.`);
          router.refresh();
          return;
        }
        const { ok, data } = await send('POST', '/messages/threads', { toUserId: to, body });
        if (ok && typeof data.id === 'string') router.push(`/messages/${data.id}`);
        else fail(data.code);
      }}
    >
      <div className="card-body stack-sm">
        <h2>New message</h2>
        {opts.roles.length > 0 && (
          <fieldset className="row">
            <legend className="sr-only">Send to</legend>
            <label>
              <input type="radio" checked={!toRole} onChange={() => setToRole(false)} /> One person
            </label>
            <label>
              <input type="radio" checked={toRole} onChange={() => setToRole(true)} /> Everyone with
              a role
            </label>
          </fieldset>
        )}
        {toRole ? (
          <div className="grid-2">
            <label>
              Role
              <select required value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                <option value="">Choose…</option>
                {opts.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            {opts.campuses.length > 1 && (
              <label>
                Campus
                <select value={campusId} onChange={(e) => setCampusId(e.target.value)}>
                  <option value="">All my campuses</option>
                  {opts.campuses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        ) : (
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
        )}
        {!toRole && people.length === 0 && (
          <p className="hint">
            You can write to the teachers and administrators you work with, and to the families they
            teach.
          </p>
        )}
        {toRole && (
          <p className="hint">
            Each person gets it as their own chat, so replies come only to you.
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
          <button type="submit" className="btn" disabled={toRole ? !roleId : !to}>
            Send
          </button>
        </div>
        {done && (
          <p role="status" className="notice">
            {done}
          </p>
        )}
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </div>
    </form>
  );
}
