'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { InfoHint } from '../../info-hint';

export interface Person {
  userId: string;
  name: string;
  username: string | null;
  className: string | null;
}

/** Archive or restore several students at once. Each goes through the same rules as doing it one by one. */
export function BulkArchive({ active, archived }: { active: Person[]; archived: Person[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<'archive' | 'restore'>('archive');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const list = (mode === 'archive' ? active : archived).filter((p) =>
    `${p.name} ${p.username ?? ''} ${p.className ?? ''}`.toLowerCase().includes(q.toLowerCase()),
  );

  async function run() {
    if (
      mode === 'archive' &&
      !window.confirm(
        `Archive ${picked.size} student${picked.size === 1 ? '' : 's'}? They will not be able to sign in. Records are kept.`,
      )
    )
      return;
    setBusy(true);
    setMsg(null);
    const { ok, data } = await send('POST', '/student-tools/bulk', {
      kind: 'student',
      action: mode,
      userIds: [...picked],
    });
    setBusy(false);
    if (!ok) return setMsg({ ok: false, text: messageFor(data.code as string | undefined) });
    const failed = (data.results as { ok: boolean }[]).filter((r) => !r.ok).length;
    setMsg({
      ok: failed === 0,
      text: `${data.done} done${failed ? `, ${failed} could not be changed` : ''}.`,
    });
    setPicked(new Set());
    router.refresh();
  }

  return (
    <section className="card quiz-form">
      <header className="card-head">
        <h2>Archive or restore several students</h2>
      </header>
      <div className="card-body stack-sm">
        <div className="row">
          <button
            type="button"
            className={mode === 'archive' ? 'btn small' : 'btn small secondary'}
            {...hintProps('students.bulk.show_active')}
            onClick={() => {
              setMode('archive');
              setPicked(new Set());
            }}
          >
            Archive ({active.length})
          </button>
          <button
            type="button"
            className={mode === 'restore' ? 'btn small' : 'btn small secondary'}
            {...hintProps('students.bulk.show_archived')}
            onClick={() => {
              setMode('restore');
              setPicked(new Set());
            }}
          >
            Restore ({archived.length})
          </button>
          <input
            type="search"
            aria-label="Search students"
            placeholder="Search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="checklist">
          {list.length === 0 && <p className="empty-state">Nobody to show.</p>}
          {list.map((p) => (
            <label key={p.userId} className="check">
              <input
                type="checkbox"
                checked={picked.has(p.userId)}
                onChange={(e) =>
                  setPicked((s) => {
                    const n = new Set(s);
                    e.target.checked ? n.add(p.userId) : n.delete(p.userId);
                    return n;
                  })
                }
              />
              {p.name}
              <small className="muted">
                {p.username ? ` @${p.username}` : ''}
                {p.className ? ` · ${p.className}` : ''}
              </small>
            </label>
          ))}
        </div>
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={busy || picked.size === 0}
            onClick={run}
            {...hintProps('students.bulk.run')}
          >
            {mode === 'archive' ? 'Archive' : 'Restore'} {picked.size || ''} selected
          </button>
          <InfoHint id="students.bulk.run" />
          {list.length > 0 && (
            <button
              type="button"
              className="btn secondary"
              onClick={() => setPicked(new Set(list.map((p) => p.userId)))}
              {...hintProps('common.select_all')}
            >
              Select all shown
            </button>
          )}
        </div>
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'status ok' : 'alert'}>
            {msg.text}
          </p>
        )}
      </div>
    </section>
  );
}
