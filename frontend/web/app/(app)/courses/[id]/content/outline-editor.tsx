'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { toZonedInput, zonedToIso } from '../../../../../lib/format';
import { DateTimeInput } from '../../../../date-time-input';

type Kind = 'chapter' | 'section' | 'lesson';
export interface TreeData {
  course: { id: string; name: string; libraryShared: boolean };
  nodes: {
    id: string;
    parentId: string | null;
    kind: Kind;
    title: string;
    description: string | null;
    status: 'draft' | 'published';
    skill: string | null;
    visibleFrom: string | null;
    blocks: number;
  }[];
}
type N = TreeData['nodes'][number];
type Act = (
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  done?: string,
) => Promise<boolean>;
interface Ctx {
  courseId: string;
  nodes: N[];
  canManage: boolean;
  busy: boolean;
  act: Act;
}

function Branch({ ctx, parent, depth }: { ctx: Ctx; parent: string | null; depth: number }) {
  const kids = ctx.nodes.filter((n) => n.parentId === parent);
  if (!kids.length) return null;
  return (
    <ul className={depth ? 'lesson-tree nested' : 'lesson-tree'}>
      {kids.map((n) => (
        <Row key={n.id} ctx={ctx} n={n} depth={depth} />
      ))}
    </ul>
  );
}

function Row({ ctx, n, depth }: { ctx: Ctx; n: N; depth: number }) {
  const { courseId, canManage, busy, act } = ctx;
  const [t, setT] = useState(n.title);
  const [skill, setSkill] = useState(n.skill ?? '');
  const [when, setWhen] = useState(toZonedInput(n.visibleFrom));
  const [child, setChild] = useState('');
  const add = async (kind: Kind) => {
    if (
      await act('POST', `/content/courses/${courseId}/nodes`, {
        kind,
        parentId: n.id,
        title: child,
      })
    )
      setChild('');
  };
  return (
    <li>
      <div className="outline-row">
        <span className={n.status === 'published' ? 'status ok' : 'status warn'}>
          {n.status === 'published' ? 'Published' : 'Draft'}
        </span>
        <strong>{n.title}</strong>
        <span className="muted">
          {n.kind}
          {n.kind === 'lesson' ? ` · ${n.blocks} part${n.blocks === 1 ? '' : 's'}` : ''}
        </span>
        {canManage && (
          <span className="row">
            {n.kind === 'lesson' && (
              <Link
                className="btn small secondary"
                href={`/courses/${courseId}/content/lesson/${n.id}`}
              >
                Edit lesson
              </Link>
            )}
            <button
              type="button"
              className="btn small secondary"
              disabled={busy}
              onClick={() =>
                act('PATCH', `/content/nodes/${n.id}`, {
                  status: n.status === 'published' ? 'draft' : 'published',
                })
              }
            >
              {n.status === 'published' ? 'Make draft' : 'Publish'}
            </button>
            <button
              type="button"
              className="btn small secondary"
              aria-label={`Move ${n.title} up`}
              disabled={busy}
              onClick={() => act('POST', `/content/nodes/${n.id}/move`, { direction: 'up' })}
            >
              ↑
            </button>
            <button
              type="button"
              className="btn small secondary"
              aria-label={`Move ${n.title} down`}
              disabled={busy}
              onClick={() => act('POST', `/content/nodes/${n.id}/move`, { direction: 'down' })}
            >
              ↓
            </button>
          </span>
        )}
      </div>
      {canManage && (
        <details className="outline-details">
          <summary>Details</summary>
          <div className="stack-sm">
            <div className="grid-2">
              <label>
                Title
                <input
                  type="text"
                  maxLength={200}
                  value={t}
                  onChange={(e) => setT(e.target.value)}
                />
              </label>
              {n.kind === 'lesson' && (
                <label>
                  Skill this lesson teaches (optional)
                  <input
                    type="text"
                    maxLength={60}
                    value={skill}
                    onChange={(e) => setSkill(e.target.value)}
                  />
                </label>
              )}
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control */}
              <label>
                Opens for students on (optional)
                <DateTimeInput value={when} onChange={setWhen} />
              </label>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() =>
                  act(
                    'PATCH',
                    `/content/nodes/${n.id}`,
                    {
                      title: t,
                      skill: skill || null,
                      visibleFrom: when ? zonedToIso(when) : null,
                    },
                    'Saved.',
                  )
                }
              >
                Save details
              </button>
              <button
                type="button"
                className="btn small secondary danger-text"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Delete “${n.title}” and everything inside it?`))
                    void act('DELETE', `/content/nodes/${n.id}`);
                }}
              >
                Delete
              </button>
            </div>
            {n.kind !== 'lesson' && (
              <div className="row">
                <input
                  type="text"
                  aria-label={`Add inside ${n.title}`}
                  placeholder={
                    n.kind === 'chapter' ? 'New section or lesson title' : 'New lesson title'
                  }
                  value={child}
                  onChange={(e) => setChild(e.target.value)}
                />
                {n.kind === 'chapter' && (
                  <button
                    type="button"
                    className="btn small secondary"
                    disabled={busy || !child.trim()}
                    onClick={() => add('section')}
                  >
                    Add section
                  </button>
                )}
                <button
                  type="button"
                  className="btn small secondary"
                  disabled={busy || !child.trim()}
                  onClick={() => add('lesson')}
                >
                  Add lesson
                </button>
              </div>
            )}
          </div>
        </details>
      )}
      <Branch ctx={ctx} parent={n.id} depth={depth + 1} />
    </li>
  );
}

export function OutlineEditor({
  courseId,
  data,
  library,
  canManage,
}: {
  courseId: string;
  data: TreeData;
  library: { id: string; name: string; teacher: string | null; lessons: number }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState('');

  const act: Act = async (method, path, body, done) => {
    setBusy(true);
    setErr(null);
    setNote(null);
    const r = await send(method, path, body);
    setBusy(false);
    if (!r.ok) {
      setErr(messageFor(r.data.code as string | undefined));
      return false;
    }
    if (done) setNote(done);
    router.refresh();
    return true;
  };
  const ctx: Ctx = { courseId, nodes: data.nodes, canManage, busy, act };

  return (
    <div className="stack">
      <section className="card">
        <div className="card-body stack">
          {data.nodes.length === 0 && (
            <p className="empty-state">No content yet. Add a chapter to begin.</p>
          )}
          <Branch ctx={ctx} parent={null} depth={0} />
          {canManage && (
            <div className="row">
              <input
                type="text"
                aria-label="New chapter title"
                placeholder="New chapter title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <button
                type="button"
                className="btn"
                disabled={busy || !title.trim()}
                onClick={async () => {
                  if (
                    await act('POST', `/content/courses/${courseId}/nodes`, {
                      kind: 'chapter',
                      parentId: null,
                      title,
                    })
                  )
                    setTitle('');
                }}
              >
                Add chapter
              </button>
            </div>
          )}
        </div>
      </section>

      {canManage && (
        <section className="card">
          <header className="card-head">
            <h2>Course library</h2>
          </header>
          <div className="card-body stack">
            <label className="check">
              <input
                className="switch"
                type="checkbox"
                checked={data.course.libraryShared}
                disabled={busy}
                onChange={(e) =>
                  act('POST', `/content/courses/${courseId}/share`, { shared: e.target.checked })
                }
              />
              Let other teachers in this campus see this course’s lessons and copy them
            </label>
            <div className="row">
              <select
                aria-label="Copy lessons from"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              >
                <option value="">Copy lessons from a shared course…</option>
                {library.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.teacher ? ` (${c.teacher})` : ''} · {c.lessons} lessons
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn secondary"
                disabled={busy || !from}
                onClick={() =>
                  act(
                    'POST',
                    `/content/courses/${courseId}/copy-from/${from}`,
                    undefined,
                    'Copied in as drafts. Quizzes are not copied.',
                  )
                }
              >
                Copy into this course
              </button>
            </div>
          </div>
        </section>
      )}

      {note && (
        <p role="status" className="status ok">
          {note}
        </p>
      )}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}
