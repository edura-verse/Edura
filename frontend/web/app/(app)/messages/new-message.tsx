'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../../icons';
import { Avatar } from './bits';
import { audiences, GroupSend, MyLists, NO_OPTIONS, type Options } from './group-send';
import s from './messages.module.css';

export interface Person {
  id: string;
  name: string;
  kind: string;
}

/**
 * Like WhatsApp's "New chat" drawer: pick someone from the people you are allowed to write to and
 * their chat opens on the right. Staff can also write to a class, a year group, a list of their
 * own and (Owner and administrators) a whole kind of person; each gets their own private chat.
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
  const [opts, setOpts] = useState<Options>(NO_OPTIONS);
  const [tab, setTab] = useState<'one' | 'group' | 'lists'>('one');

  const loadOptions = useCallback(() => {
    fetch('/api/messages/broadcast/options', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((o: Options | null) => o && setOpts({ ...NO_OPTIONS, ...o }))
      .catch(() => undefined);
  }, []);
  useEffect(loadOptions, [loadOptions]);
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
      {(audiences(opts).length > 0 || opts.lists) && (
        <fieldset className={s.chips}>
          <legend className="sr-only">Send to</legend>
          {(
            [
              ['one', 'One person', true],
              ['group', 'A group', audiences(opts).length > 0],
              ['lists', 'My lists', opts.lists],
            ] as const
          )
            .filter(([, , show]) => show)
            .map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={s.chip}
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
        </fieldset>
      )}
      {tab === 'group' ? (
        <GroupSend options={opts} onSent={() => router.refresh()} />
      ) : tab === 'lists' ? (
        <MyLists onChange={loadOptions} />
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
