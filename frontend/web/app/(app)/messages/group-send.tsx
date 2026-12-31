'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../lib/client';
import { Combobox, type ComboOption } from '../../combobox';
import { displayName } from '../ui';
import { KEPT, SendIcon } from './bits';
import s from './messages.module.css';

export interface Options {
  /** The Owner and administrators: everyone of a kind, or everyone with a role. */
  everyone: boolean;
  /** Staff may keep lists of their own. */
  lists: boolean;
  roles: { id: string; name: string }[];
  campuses: { id: string; name: string }[];
  classes: { id: string; campusId: string; label: string }[];
  years: string[];
  groups: { id: string; name: string; count: number }[];
}
export const NO_OPTIONS: Options = {
  everyone: false,
  lists: false,
  roles: [],
  campuses: [],
  classes: [],
  years: [],
  groups: [],
};

type Kind =
  | 'role'
  | 'staff'
  | 'guardians'
  | 'students'
  | 'class'
  | 'class_guardians'
  | 'year'
  | 'year_guardians'
  | 'group';

/** The audiences this person can actually choose from. */
export function audiences(o: Options): [Kind, string][] {
  const out: [Kind, string, boolean][] = [
    ['class', 'A class or section', o.classes.length > 0],
    ['class_guardians', 'Guardians of a class', o.classes.length > 0],
    ['year', 'A year group', o.years.length > 0],
    ['year_guardians', 'Guardians of a year group', o.years.length > 0],
    ['staff', 'All staff', o.everyone],
    ['guardians', 'All guardians', o.everyone],
    ['students', 'All students', o.everyone],
    ['role', 'Everyone with a role', o.roles.length > 0],
    ['group', 'One of my lists', o.groups.length > 0],
  ];
  return out.filter(([, , can]) => can).map(([k, label]) => [k, label]);
}

const PROBLEMS = { CAMPUS_NOT_ALLOWED: 'You can only write to people on your own campus.' };
const failure = (data: Record<string, unknown>) =>
  fieldProblems(data, { userIds: 'the people', name: 'the list name', body: 'the message' }) ??
  messageFor(data.code as string | undefined, PROBLEMS);

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** One message to many people, each in a private chat of their own. */
export function GroupSend({ options, onSent }: { options: Options; onSent: () => void }) {
  const kinds = audiences(options);
  const [chosen, setKind] = useState<Kind | ''>('');
  const kind = (chosen || kinds[0]?.[0] || '') as Kind | '';
  const [pick, setPick] = useState('');
  const [campusId, setCampusId] = useState('');
  const [preview, setPreview] = useState<{ count: number; names: string[] } | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const second =
    kind === 'role'
      ? { label: 'Role', key: 'roleId', list: options.roles.map((r) => [r.id, r.name]) }
      : kind === 'class' || kind === 'class_guardians'
        ? { label: 'Class', key: 'classId', list: options.classes.map((c) => [c.id, c.label]) }
        : kind === 'year' || kind === 'year_guardians'
          ? { label: 'Year group', key: 'year', list: options.years.map((y) => [y, y]) }
          : kind === 'group'
            ? {
                label: 'List',
                key: 'groupId',
                list: options.groups.map((g) => [g.id, `${g.name} (${g.count})`]),
              }
            : null;
  const needsCampus =
    options.campuses.length > 1 &&
    kind !== 'class' &&
    kind !== 'class_guardians' &&
    kind !== 'group';
  const ready = kind !== '' && (!second || pick !== '');
  const to = ready
    ? JSON.stringify({
        kind,
        ...(second ? { [second.key]: pick } : {}),
        ...(needsCampus && campusId ? { campusId } : {}),
      })
    : '';

  useEffect(() => {
    setPreview(null);
    if (!to) return;
    let gone = false;
    send('POST', '/messages/broadcast/preview', JSON.parse(to)).then((res) => {
      if (gone) return;
      if (res.ok) setPreview(res.data as unknown as { count: number; names: string[] });
      else setErr(failure(res.data));
    });
    return () => {
      gone = true;
    };
  }, [to]);

  const rest = preview ? preview.count - preview.names.length : 0;

  return (
    <form
      className={s.compose}
      onSubmit={async (e) => {
        e.preventDefault();
        setErr(null);
        setDone(null);
        setBusy(true);
        const res = await send('POST', '/messages/broadcast', { ...JSON.parse(to), body });
        setBusy(false);
        if (!res.ok)
          return setErr(`That message did not send. ${failure(res.data)} It is still here.`);
        setBody('');
        setDone(`Sent to ${people(Number(res.data.sent))}.`);
        onSent();
      }}
    >
      <div className={s.fields}>
        <label>
          Send to
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as Kind);
              setPick('');
              setErr(null);
              setDone(null);
            }}
          >
            {kinds.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {second && (
          <label>
            {second.label}
            <select
              required
              value={pick}
              onChange={(e) => {
                setPick(e.target.value);
                setErr(null);
                setDone(null);
              }}
            >
              <option value="">Choose…</option>
              {second.list.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {needsCampus && (
          <label>
            Campus
            <select value={campusId} onChange={(e) => setCampusId(e.target.value)}>
              <option value="">All my campuses</option>
              {options.campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className={s.hint} aria-live="polite">
          {preview
            ? preview.count === 0
              ? 'Nobody would get this: there is no one with an active sign-in here.'
              : `${people(preview.count)} will get this, each in a private chat: ${preview.names
                  .map(displayName)
                  .join(', ')}${rest > 0 ? ` and ${rest} more` : ''}. Replies come only to you.`
            : 'Each person gets it as their own chat, so replies come only to you.'}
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
            aria-label={preview ? `Send to ${people(preview.count)}` : 'Send'}
            title={preview ? `Send to ${people(preview.count)}` : undefined}
            disabled={busy || !preview?.count || !body.trim()}
          >
            <SendIcon />
          </button>
        </div>
        <p className={s.hint}>{KEPT}</p>
      </div>
    </form>
  );
}

interface Group {
  id: string;
  name: string;
  members: { id: string; name: string }[];
}

/** A person's own lists (a team, a trip, a committee), which only they see. */
export function MyLists({ onChange }: { onChange: () => void }) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [editing, setEditing] = useState<Group | null>(null);
  const [name, setName] = useState('');
  const [members, setMembers] = useState<ComboOption[]>([]);
  const [found, setFound] = useState<ComboOption[]>([]);
  // A save or a cancel starts the picker again.
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    const res = await fetch('/api/messages/groups', { credentials: 'same-origin' });
    setGroups(res.ok ? ((await res.json()) as Group[]) : []);
  }, []);
  // The server searches: a school has more people than one list of choices should carry.
  const search = useCallback(async (q: string) => {
    const mine = ++asked.current;
    const res = await fetch(`/api/messages/recipients?q=${encodeURIComponent(q)}`, {
      credentials: 'same-origin',
    });
    if (!res.ok || mine !== asked.current) return;
    const rows = (await res.json()) as { id: string; name: string; kind: string }[];
    setFound(rows.map((p) => ({ value: p.id, label: displayName(p.name), detail: p.kind })));
  }, []);
  useEffect(() => {
    load().catch(() => setGroups([]));
    search('').catch(() => undefined);
  }, [load, search]);

  const options = [...members, ...found.filter((f) => !members.some((m) => m.value === f.value))];

  function edit(g: Group | null) {
    setEditing(g);
    setName(g?.name ?? '');
    setMembers(g?.members.map((m) => ({ value: m.id, label: displayName(m.name) })) ?? []);
    setRound((n) => n + 1);
    setErr(null);
  }

  async function saved() {
    await load();
    onChange();
  }

  return (
    <div className={s.tab}>
      <div className={s.fields}>
        <p className={s.hint}>
          Your own groups, for a team, a trip or a committee. Only you see them.
        </p>
        <ul className={s.lists}>
          {groups?.map((g) => (
            <li key={g.id}>
              <span>
                <strong>{g.name}</strong> · {people(g.members.length)}
              </span>
              <span className="row">
                <button type="button" className="btn secondary small" onClick={() => edit(g)}>
                  Edit
                </button>
                <button
                  type="button"
                  className="btn secondary small danger-text"
                  onClick={async () => {
                    if (!window.confirm(`Delete the list “${g.name}”?`)) return;
                    const res = await send('DELETE', `/messages/groups/${g.id}`);
                    if (!res.ok) return setErr(failure(res.data));
                    if (editing?.id === g.id) edit(null);
                    await saved();
                  }}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
        {groups?.length === 0 && <p className={s.hint}>No lists yet.</p>}
        <form
          className="stack-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErr(null);
            const body = { name, userIds: members.map((m) => m.value) };
            const res = editing
              ? await send('PUT', `/messages/groups/${editing.id}`, body)
              : await send('POST', '/messages/groups', body);
            setBusy(false);
            if (!res.ok) return setErr(failure(res.data));
            edit(null);
            await saved();
          }}
        >
          <label>
            List name
            <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control */}
          <label>
            Add people
            <Combobox
              key={round}
              multiple
              required
              options={options}
              defaultValue={members.map((m) => m.value)}
              placeholder="Type a name"
              onQuery={(q) => void search(q).catch(() => undefined)}
              onChange={(ids) =>
                setMembers(ids.flatMap((id) => options.find((o) => o.value === id) ?? []))
              }
            />
          </label>
          {err && (
            <p role="alert" className={s.err}>
              {err}
            </p>
          )}
          <div className="row">
            <button type="submit" className="btn small" disabled={busy}>
              {editing ? 'Save changes' : 'Save list'}
            </button>
            {editing && (
              <button type="button" className="btn secondary small" onClick={() => edit(null)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
