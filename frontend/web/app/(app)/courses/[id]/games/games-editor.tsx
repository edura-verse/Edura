'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';
import { FileField } from '../../../file-field';

export type Item =
  | {
      kind: 'pair';
      term: string;
      meaning: string;
      link?: string;
      termLabel?: string;
      meaningLabel?: string;
    }
  | { kind: 'gap'; before: string; answer: string; after: string }
  | { kind: 'group'; name: string; members: string[] }
  | { kind: 'sequence'; name: string; steps: string[] }
  | { kind: 'word'; word: string; hint: string | null };
export interface Outline {
  enabled: boolean;
  games: { id: string; name: string; emoji: string }[];
  topics: {
    id: string;
    title: string;
    status: 'draft' | 'published';
    sourceName: string | null;
    levels: {
      id: string;
      title: string;
      games: string[];
      items: { id: string; item: Item; source: string | null; origin: string }[];
    }[];
  }[];
}

const OWN = {
  GAMES_OLD_FILE_FORMAT:
    'That is an old .doc or .ppt file. Open it and “Save as” .docx or .pptx, then upload again.',
  GAMES_NO_TEXT:
    'No text could be read from that file. A scanned document has only pictures of pages; upload the original file instead.',
  UNSUPPORTED_MEDIA_TYPE: 'Upload a PDF, Word (.docx) or PowerPoint (.pptx) file.',
  PAYLOAD_TOO_LARGE: 'That file is too big (20 MB and 300 pages at most).',
  GAMES_CLASS_NOT_ENABLED:
    'Play & Learn is not switched on for this course’s class. The super admin can add the class on the Play & Learn page.',
  VALIDATION_FAILED:
    'Please check what you entered. A topic needs enough questions for at least one game before it can be published.',
};

/** One line describing an item, as a teacher would check it. */
export function describe(it: Item): string {
  switch (it.kind) {
    case 'pair':
      return it.meaningLabel
        ? `${it.termLabel ?? 'Word'}: ${it.term} → ${it.meaningLabel}: ${it.meaning}`
        : `${it.term} → ${it.meaning}`;
    case 'gap':
      return `${it.before}[${it.answer}]${it.after}`;
    case 'group':
      return `${it.name}: ${it.members.join(', ')}`;
    case 'sequence':
      return `${it.name}: ${it.steps.join(' → ')}`;
    case 'word':
      return `Spell “${it.word}”${it.hint ? ` (clue: ${it.hint})` : ''}`;
  }
}
const KIND: Record<Item['kind'], string> = {
  pair: 'Pair',
  gap: 'Fill the gap',
  group: 'Group',
  sequence: 'Steps in order',
  word: 'Spelling word',
};

export function GamesEditor({
  courseId,
  outline,
  canManage,
}: {
  courseId: string;
  outline: Outline;
  canManage: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const gameName = (g: string) => {
    const x = outline.games.find((y) => y.id === g);
    return x ? `${x.emoji} ${x.name}` : g;
  };

  async function act(method: 'POST' | 'PATCH', path: string, body: unknown, done?: string) {
    setBusy(true);
    setMsg(null);
    const { ok, data } = await send(method, path, body);
    setBusy(false);
    if (!ok) {
      setMsg({
        ok: false,
        text: fieldProblems(data, {}) ?? messageFor(data.code as string | undefined, OWN),
      });
      return false;
    }
    if (done) setMsg({ ok: true, text: done });
    router.refresh();
    return true;
  }

  async function upload(file: File) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(
        `/api/games/courses/${courseId}/file?name=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        code?: string;
        topics?: number;
        levels?: number;
        items?: number;
      };
      if (!res.ok) setMsg({ ok: false, text: messageFor(data.code, OWN) });
      else {
        setMsg({
          ok: true,
          text: `Read “${file.name}”: ${data.topics} topics, ${data.levels} levels, ${data.items} questions found. Check them below, then publish.`,
        });
        router.refresh();
      }
    } catch {
      setMsg({ ok: false, text: messageFor('NETWORK') });
    }
    setBusy(false);
  }

  return (
    <div className="stack">
      {!outline.enabled && (
        <p role="status" className="status warn">
          Play & Learn is not switched on for this course’s class, so students cannot see these
          games and nothing can be uploaded or published. The super admin can add the class on the
          Play & Learn page.
        </p>
      )}
      {canManage && outline.enabled && (
        <section className="card">
          <div className="card-body stack-sm">
            <label className="stack-sm">
              <strong>Upload a course file</strong>
              <span className="muted">
                PDF, Word (.docx) or PowerPoint (.pptx), up to 20 MB. Use headings (Heading 1 for
                topics, Heading 2 for levels), lists, tables and bold key words: the clearer the
                layout, the more games Edura can make.
              </span>
              <FileField
                accept=".pdf,.docx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void upload(f);
                  e.target.value = '';
                }}
              />
            </label>
            {busy && <p className="muted">Reading the file…</p>}
          </div>
        </section>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'status ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      {outline.topics.length === 0 && (
        <p className="empty-state card">No topics yet. Upload the course file to start.</p>
      )}
      {outline.topics.map((t, ti) => {
        const playable = t.levels.filter((l) => l.games.length > 0).length;
        return (
          <section key={t.id} className="card">
            <header className="card-head">
              <h2>
                {t.title}{' '}
                <span className={t.status === 'published' ? 'status ok' : 'status warn'}>
                  {t.status === 'published' ? 'Published' : 'Draft'}
                </span>
              </h2>
              <Link className="card-more" href={`/courses/${courseId}/games/progress/${t.id}`}>
                Student progress →
              </Link>
            </header>
            <div className="card-body stack">
              <p className="muted">
                {t.levels.length} levels, {playable} with games
                {t.sourceName ? ` · from ${t.sourceName}` : ''}
              </p>
              {canManage && (
                <div className="row wrap">
                  <Rename
                    value={t.title}
                    busy={busy}
                    onSave={(title) => act('PATCH', `/games/topics/${t.id}`, { title })}
                  />
                  {t.status === 'published' ? (
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy}
                      onClick={() =>
                        act(
                          'PATCH',
                          `/games/topics/${t.id}`,
                          { status: 'draft' },
                          'Hidden from students.',
                        )
                      }
                    >
                      Unpublish
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        act(
                          'PATCH',
                          `/games/topics/${t.id}`,
                          { status: 'published' },
                          `“${t.title}” is published.`,
                        )
                      }
                    >
                      Publish
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy || ti === 0}
                    onClick={() => act('PATCH', `/games/topics/${t.id}`, { position: ti - 1 })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy || ti === outline.topics.length - 1}
                    onClick={() => act('PATCH', `/games/topics/${t.id}`, { position: ti + 1 })}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busy}
                    onClick={() =>
                      act(
                        'PATCH',
                        `/games/topics/${t.id}`,
                        { status: 'archived' },
                        'Topic removed.',
                      )
                    }
                  >
                    Remove topic
                  </button>
                </div>
              )}
              <ol className="stack">
                {t.levels.map((l, li) => (
                  <li key={l.id} className="stack-sm">
                    <div className="row wrap">
                      <strong>
                        Level {li + 1}: {l.title}
                      </strong>
                      {l.games.length ? (
                        l.games.map((g) => (
                          <span key={g} className="status">
                            {gameName(g)}
                          </span>
                        ))
                      ) : (
                        <span className="status warn">No game yet: add more questions</span>
                      )}
                    </div>
                    <details>
                      <summary>
                        {l.items.length} question{l.items.length === 1 ? '' : 's'}
                      </summary>
                      <ul className="plain-list stack-sm game-items">
                        {l.items.map((i) => (
                          <ItemRow
                            key={i.id}
                            row={i}
                            levels={t.levels.filter((x) => x.id !== l.id)}
                            canManage={canManage}
                            busy={busy}
                            act={act}
                          />
                        ))}
                      </ul>
                      {canManage && (
                        <ItemForm
                          busy={busy}
                          onSave={(item) =>
                            act('POST', `/games/levels/${l.id}/items`, item, 'Question added.')
                          }
                        />
                      )}
                    </details>
                    {canManage && (
                      <div className="row wrap">
                        <Rename
                          value={l.title}
                          busy={busy}
                          onSave={(title) => act('PATCH', `/games/levels/${l.id}`, { title })}
                        />
                        <button
                          type="button"
                          className="btn secondary small"
                          disabled={busy || li === 0}
                          onClick={() =>
                            act('PATCH', `/games/levels/${l.id}`, { position: li - 1 })
                          }
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn secondary small"
                          disabled={busy || li === t.levels.length - 1}
                          onClick={() =>
                            act('PATCH', `/games/levels/${l.id}`, { position: li + 1 })
                          }
                        >
                          ↓
                        </button>
                        {li > 0 && (
                          <button
                            type="button"
                            className="btn secondary small"
                            disabled={busy}
                            onClick={() =>
                              act(
                                'POST',
                                `/games/levels/${l.id}/merge`,
                                { intoLevelId: t.levels[li - 1]?.id },
                                'Levels merged.',
                              )
                            }
                          >
                            Merge into level {li}
                          </button>
                        )}
                        <select
                          aria-label={`Move level ${l.title} to another topic`}
                          disabled={busy}
                          value=""
                          onChange={(e) =>
                            e.target.value &&
                            act(
                              'PATCH',
                              `/games/levels/${l.id}`,
                              { topicId: e.target.value },
                              'Level moved.',
                            )
                          }
                        >
                          <option value="">Move to topic…</option>
                          {outline.topics
                            .filter((x) => x.id !== t.id)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.title}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          className="btn ghost small"
                          disabled={busy}
                          onClick={() =>
                            act(
                              'PATCH',
                              `/games/levels/${l.id}`,
                              { archived: true },
                              'Level removed.',
                            )
                          }
                        >
                          Remove level
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
              {canManage && (
                <AddNamed
                  label="Add a level"
                  busy={busy}
                  onSave={(title) => act('POST', `/games/topics/${t.id}/levels`, { title })}
                />
              )}
            </div>
          </section>
        );
      })}
      {canManage && (
        <AddNamed
          label="Add a topic"
          busy={busy}
          onSave={(title) => act('POST', `/games/courses/${courseId}/topics`, { title })}
        />
      )}
    </div>
  );
}

function ItemRow({
  row,
  levels,
  canManage,
  busy,
  act,
}: {
  row: Outline['topics'][number]['levels'][number]['items'][number];
  levels: { id: string; title: string }[];
  canManage: boolean;
  busy: boolean;
  act: (m: 'POST' | 'PATCH', path: string, body: unknown, done?: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <li className="stack-sm">
      <div className="row wrap">
        <span className="status">{KIND[row.item.kind]}</span>
        <span>{describe(row.item)}</span>
        {row.origin === 'manual' && <span className="muted">(added by hand)</span>}
      </div>
      {row.source && <span className="muted small">From: “{row.source}”</span>}
      {canManage && (
        <div className="row wrap">
          <button
            type="button"
            className="btn ghost small"
            disabled={busy}
            onClick={() => setEditing(!editing)}
          >
            {editing ? 'Cancel' : 'Edit'}
          </button>
          <button
            type="button"
            className="btn ghost small"
            disabled={busy}
            onClick={() => act('PATCH', `/games/items/${row.id}`, { archived: true })}
          >
            Delete
          </button>
          {levels.length > 0 && (
            <select
              aria-label="Move to level"
              disabled={busy}
              value=""
              onChange={(e) =>
                e.target.value &&
                act('PATCH', `/games/items/${row.id}`, { levelId: e.target.value })
              }
            >
              <option value="">Move to level…</option>
              {levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {editing && (
        <ItemForm
          initial={row.item}
          busy={busy}
          onSave={async (item) => {
            const ok = await act('PATCH', `/games/items/${row.id}`, { item }, 'Question saved.');
            if (ok) setEditing(false);
            return ok;
          }}
        />
      )}
    </li>
  );
}

const lines = (s: string) =>
  s
    .split(/\n|,/)
    .map((x) => x.trim())
    .filter(Boolean);

/** Add or edit one item. Lists (members, steps) are one per line or comma separated. */
export function ItemForm({
  initial,
  busy,
  onSave,
}: {
  initial?: Item;
  busy: boolean;
  onSave: (item: Item) => Promise<boolean>;
}) {
  const [kind, setKind] = useState<Item['kind']>(initial?.kind ?? 'pair');
  const v = (initial ?? {}) as Record<string, unknown>;
  const [a, setA] = useState(String(v.term ?? v.before ?? v.name ?? v.word ?? ''));
  const [b, setB] = useState(
    String(
      v.meaning ??
        v.answer ??
        (Array.isArray(v.members)
          ? v.members.join('\n')
          : Array.isArray(v.steps)
            ? v.steps.join('\n')
            : (v.hint ?? '')),
    ),
  );
  const [c, setC] = useState(String(v.after ?? ''));
  const build = (): Item => {
    const keep = initial?.kind === 'pair' && kind === 'pair' ? initial : null;
    switch (kind) {
      case 'pair':
        return { ...(keep ?? {}), kind, term: a, meaning: b };
      case 'gap':
        return { kind, before: a, answer: b, after: c };
      case 'group':
        return { kind, name: a, members: lines(b) };
      case 'sequence':
        return { kind, name: a, steps: lines(b) };
      case 'word':
        return { kind, word: a.trim(), hint: b.trim() || null };
    }
  };
  const labels: Record<Item['kind'], [string, string, string?]> = {
    pair: ['Word', 'Partner (meaning, opposite, answer…)'],
    gap: ['Text before the gap', 'Missing word', 'Text after the gap'],
    group: ['Group name', 'Members (one per line)'],
    sequence: ['Name (e.g. Life cycle of a frog)', 'Steps in order (one per line)'],
    word: ['Word', 'Clue (optional)'],
  };
  const [la, lb, lc] = labels[kind];
  return (
    <form
      className="stack-sm item-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if ((await onSave(build())) && !initial) {
          setA('');
          setB('');
          setC('');
        }
      }}
    >
      {!initial && (
        <label>
          Add a question{' '}
          <select value={kind} onChange={(e) => setKind(e.target.value as Item['kind'])}>
            {Object.entries(KIND).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="stack-sm">
        {la}
        <input
          value={a}
          onChange={(e) => setA(e.target.value)}
          required={kind !== 'gap'}
          maxLength={300}
        />
      </label>
      {kind === 'group' || kind === 'sequence' ? (
        <label className="stack-sm">
          {lb}
          <textarea value={b} onChange={(e) => setB(e.target.value)} rows={4} required />
        </label>
      ) : (
        <label className="stack-sm">
          {lb}
          <input
            value={b}
            onChange={(e) => setB(e.target.value)}
            required={kind !== 'word'}
            maxLength={300}
          />
        </label>
      )}
      {lc && (
        <label className="stack-sm">
          {lc}
          <input value={c} onChange={(e) => setC(e.target.value)} maxLength={300} />
        </label>
      )}
      <button type="submit" className="btn small" disabled={busy}>
        {initial ? 'Save' : 'Add'}
      </button>
    </form>
  );
}

function Rename({
  value,
  busy,
  onSave,
}: {
  value: string;
  busy: boolean;
  onSave: (v: string) => Promise<boolean>;
}) {
  const [v, setV] = useState(value);
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim() && v !== value) void onSave(v.trim());
      }}
    >
      <input aria-label="Name" value={v} onChange={(e) => setV(e.target.value)} maxLength={200} />
      <button
        type="submit"
        className="btn secondary small"
        disabled={busy || !v.trim() || v === value}
      >
        Rename
      </button>
    </form>
  );
}

function AddNamed({
  label,
  busy,
  onSave,
}: {
  label: string;
  busy: boolean;
  onSave: (v: string) => Promise<boolean>;
}) {
  const [v, setV] = useState('');
  return (
    <form
      className="row"
      onSubmit={async (e) => {
        e.preventDefault();
        if (v.trim() && (await onSave(v.trim()))) setV('');
      }}
    >
      <input
        aria-label={label}
        placeholder={label}
        value={v}
        onChange={(e) => setV(e.target.value)}
        maxLength={200}
      />
      <button type="submit" className="btn secondary" disabled={busy || !v.trim()}>
        {label}
      </button>
    </form>
  );
}
