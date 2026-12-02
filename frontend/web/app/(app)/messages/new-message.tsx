'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { Icon } from '../../icons';
import { Avatar, KEPT, SendIcon } from './bits';
import s from './messages.module.css';

export interface Person {
  id: string;
  name: string;
  kind: string;
}
interface Options {
  roles: { id: string; name: string }[];
  campuses: { id: string; name: string }[];
}

/**
 * Like WhatsApp's "New chat" drawer: pick someone from the people you are allowed to write to and
 * their chat opens on the right. The Owner and administrators can also write to everyone with a
 * role; each person gets their own private chat.
 */
export function NewMessage({
  onBack,
  onPick,
  picked,
}: {
  onBack: () => void;
  onPick: (p: Person) => void;
  picked?: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [opts, setOpts] = useState<Options>({ roles: [], campuses: [] });
  const [toRole, setToRole] = useState(false);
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
        setPeople(res.ok ? ((await res.json()) as Person[]) : []);
      } catch {
        setPeople([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className={s.compose}>
      <header className={s.bar}>
        <button type="button" className={s.iconBtn} onClick={onBack} aria-label="Back to chats">
          <span className={s.flip}>
            <Icon name="arrow" />
          </span>
        </button>
        <h2>New message</h2>
      </header>
      {opts.roles.length > 0 && (
        <fieldset className={s.chips}>
          <legend className="sr-only">Send to</legend>
          <button
            type="button"
            className={s.chip}
            aria-pressed={!toRole}
            onClick={() => setToRole(false)}
          >
            One person
          </button>
          <button
            type="button"
            className={s.chip}
            aria-pressed={toRole}
            onClick={() => setToRole(true)}
          >
            Everyone with a role
          </button>
        </fieldset>
      )}
      {toRole ? (
        <form
          className={s.compose}
          onSubmit={async (e) => {
            e.preventDefault();
            setErr(null);
            setDone(null);
            const { ok, data } = await send('POST', '/messages/broadcast', {
              roleId,
              ...(campusId ? { campusId } : {}),
              body,
            });
            if (!ok)
              return setErr(
                data.code === 'CAMPUS_NOT_ALLOWED'
                  ? 'You can only write to people on your own campus.'
                  : messageFor(data.code as string | undefined),
              );
            setBody('');
            setDone(`Sent to ${data.sent} ${data.sent === 1 ? 'person' : 'people'}.`);
            router.refresh();
          }}
        >
          <div className={s.fields}>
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
            <p className={s.hint}>
              Each person gets it as their own chat, so replies come only to you.
            </p>
          </div>
          <div className={s.composeFoot}>
            {done && (
              <p role="status" className={s.ok}>
                {done}
              </p>
            )}
            {err && (
              <p role="alert" className={s.err}>
                {err}
              </p>
            )}
            <div className={s.composer}>
              <textarea
                rows={2}
                required
                maxLength={4000}
                placeholder="Type a message"
                aria-label="Message"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              <button
                type="submit"
                className={s.send}
                aria-label="Send"
                disabled={!roleId || !body.trim()}
              >
                <SendIcon />
              </button>
            </div>
            <p className={s.hint}>{KEPT}</p>
          </div>
        </form>
      ) : (
        <>
          <div className={s.search}>
            <label>
              <Icon name="search" size={16} />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find someone"
                aria-label="Find someone"
              />
            </label>
          </div>
          <ul className={s.list}>
            {people.length === 0 && (
              <li className={s.emptyList}>
                You can write to the teachers and administrators you work with, and to the families
                they teach.
              </li>
            )}
            {people.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={s.item}
                  aria-pressed={picked === p.id}
                  onClick={() => onPick(p)}
                >
                  <Avatar name={p.name} />
                  <span className={s.itemText}>
                    <span className={s.name}>{p.name}</span>
                    <span />
                    <span className={`${s.preview} ${s.kind}`}>{p.kind}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
