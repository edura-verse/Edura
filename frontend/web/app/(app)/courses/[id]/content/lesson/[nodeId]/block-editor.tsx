'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../../lib/client';
import { Lite } from '../../../../../../../lib/markdown';
import { type FileRef, Media } from '../../../../../media';
import { UploadField } from '../../../../../upload-field';

type Kind = 'text' | 'image' | 'audio' | 'pdf' | 'link' | 'quiz';
export interface BlockData {
  kind: Kind;
  body: string | null;
  caption: string | null;
  fileId: string | null;
  assessmentId: string | null;
}
interface B {
  key: string;
  kind: Kind;
  body: string;
  caption: string;
  file: FileRef | null;
  assessmentId: string;
}
const LABEL: Record<Kind, string> = {
  text: 'Text',
  image: 'Image',
  audio: 'Audio',
  pdf: 'PDF',
  link: 'Link',
  quiz: 'Quiz',
};
let n = 0;
const key = () => `b${Date.now().toString(36)}${n++}`;

export function BlockEditor({
  nodeId,
  initial,
  quizzes,
}: {
  nodeId: string;
  initial: BlockData[];
  quizzes: { id: string; title: string }[];
}) {
  const router = useRouter();
  const [blocks, setBlocks] = useState<B[]>(
    initial.map((b) => ({
      key: key(),
      kind: b.kind,
      body: b.body ?? '',
      caption: b.caption ?? '',
      file: b.fileId ? { id: b.fileId, kind: b.kind } : null,
      assessmentId: b.assessmentId ?? '',
    })),
  );
  const [adding, setAdding] = useState<Kind>('text');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string[] } | null>(null);
  const [preview, setPreview] = useState(false);

  const patch = (k: string, p: Partial<B>) =>
    setBlocks((all) => all.map((b) => (b.key === k ? { ...b, ...p } : b)));
  const move = (i: number, by: number) =>
    setBlocks((all) => {
      const to = i + by;
      if (to < 0 || to >= all.length) return all;
      const next = [...all];
      [next[i], next[to]] = [next[to] as B, next[i] as B];
      return next;
    });

  async function save() {
    setBusy(true);
    setMsg(null);
    const { ok, data } = await send('PUT', `/content/nodes/${nodeId}/blocks`, {
      blocks: blocks.map((b) => ({
        kind: b.kind,
        body: b.kind === 'text' || b.kind === 'link' ? b.body : null,
        caption: b.caption || null,
        fileId: b.file?.id ?? null,
        assessmentId: b.kind === 'quiz' ? b.assessmentId || null : null,
      })),
    });
    setBusy(false);
    if (ok) {
      setMsg({ ok: true, text: ['Lesson saved.'] });
      router.refresh();
    } else {
      const detail = Array.isArray(data.detail)
        ? (data.detail as { path?: string; message?: string }[]).map(
            (d) =>
              `${/blocks\.(\d+)/.exec(d.path ?? '')?.[1] ? `Part ${Number(/blocks\.(\d+)/.exec(d.path ?? '')?.[1]) + 1}` : 'Lesson'}: ${d.message}`,
          )
        : [];
      setMsg({
        ok: false,
        text: detail.length ? detail : [messageFor(data.code as string | undefined)],
      });
    }
  }

  return (
    <div className="stack quiz-form">
      {blocks.map((b, i) => (
        <section key={b.key} className="card">
          <div className="card-body stack-sm">
            <header className="qe-head">
              <strong>
                {i + 1}. {LABEL[b.kind]}
              </strong>
              <span className="row">
                <button
                  type="button"
                  className="btn secondary small"
                  aria-label="Move up"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn secondary small"
                  aria-label="Move down"
                  disabled={i === blocks.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => setBlocks((all) => all.filter((x) => x.key !== b.key))}
                >
                  Remove
                </button>
              </span>
            </header>
            {b.kind === 'text' && (
              <label>
                Text (a blank line starts a new paragraph; “# ” makes a heading, “- ” a list,
                **bold**, *italic*)
                <textarea
                  rows={6}
                  maxLength={20000}
                  value={b.body}
                  onChange={(e) => patch(b.key, { body: e.target.value })}
                />
              </label>
            )}
            {b.kind === 'link' && (
              <div className="grid-2">
                <label>
                  Address (starts with https://)
                  <input
                    type="url"
                    maxLength={500}
                    value={b.body}
                    onChange={(e) => patch(b.key, { body: e.target.value })}
                  />
                </label>
                <label>
                  Link text
                  <input
                    type="text"
                    maxLength={500}
                    value={b.caption}
                    onChange={(e) => patch(b.key, { caption: e.target.value })}
                  />
                </label>
              </div>
            )}
            {(b.kind === 'image' || b.kind === 'audio' || b.kind === 'pdf') && (
              <>
                <UploadField
                  kind={b.kind}
                  label={`Upload ${LABEL[b.kind].toLowerCase()}`}
                  value={b.file}
                  onChange={(file) => patch(b.key, { file })}
                />
                <label>
                  Caption (optional)
                  <input
                    type="text"
                    maxLength={500}
                    value={b.caption}
                    onChange={(e) => patch(b.key, { caption: e.target.value })}
                  />
                </label>
              </>
            )}
            {b.kind === 'quiz' && (
              <label>
                Quiz from this course
                <select
                  value={b.assessmentId}
                  onChange={(e) => patch(b.key, { assessmentId: e.target.value })}
                >
                  <option value="">Choose a quiz…</option>
                  {quizzes.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </section>
      ))}

      <div className="row qe-add">
        <select
          aria-label="Type of part to add"
          value={adding}
          onChange={(e) => setAdding(e.target.value as Kind)}
        >
          {(Object.keys(LABEL) as Kind[]).map((k) => (
            <option key={k} value={k}>
              {LABEL[k]}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn secondary"
          onClick={() =>
            setBlocks((all) => [
              ...all,
              { key: key(), kind: adding, body: '', caption: '', file: null, assessmentId: '' },
            ])
          }
        >
          Add part
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={() => setPreview(!preview)}
          disabled={blocks.length === 0}
        >
          {preview ? 'Hide preview' : 'Preview'}
        </button>
        <button type="button" className="btn" onClick={save} disabled={busy}>
          {busy ? 'Saving…' : 'Save lesson'}
        </button>
      </div>

      {preview && (
        <section className="card">
          <header className="card-head">
            <h2>Preview</h2>
            <span className="muted">As a student sees it</span>
          </header>
          <div className="card-body stack">
            {blocks.map((b) => (
              <div key={b.key}>
                {b.kind === 'text' && <Lite text={b.body} />}
                {b.file && <Media file={b.file} caption={b.caption} />}
                {b.kind === 'link' && <a href={b.body}>{b.caption || b.body}</a>}
                {b.kind === 'quiz' && (
                  <p className="muted">
                    A quiz: {quizzes.find((q) => q.id === b.assessmentId)?.title ?? 'none chosen'}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {msg && (
        <div role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'status ok' : 'alert'}>
          {msg.text.length === 1 ? (
            msg.text[0]
          ) : (
            <ul className="plain-list">
              {msg.text.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
