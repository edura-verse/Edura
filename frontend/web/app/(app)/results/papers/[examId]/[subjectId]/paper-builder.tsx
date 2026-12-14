'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../lib/client';
import { type QType, TYPES, typeLabel } from '../../../../../../lib/quiz';
import {
  type Body,
  BodyEditor,
  cleanBody,
  defaultBody,
  newId,
} from '../../../../assessments/[id]/quiz/question-editor';

interface Q {
  id: string;
  type: QType;
  prompt: string;
  marks: number;
  body: Body;
}
interface Section {
  id: string;
  heading: string;
  instructions?: string;
  attemptAny?: number;
  questions: Q[];
}
export interface PaperContent {
  timeMinutes?: number;
  instructions?: string;
  sections: Section[];
}

/** The answer key is optional, so nothing starts out marked as the right answer. */
const freshBody = (t: QType): Body =>
  t === 'mcq' ? { ...defaultBody(t), correctId: '' } : defaultBody(t);

const sectionMarks = (s: Section) => {
  const m = s.questions.filter((q) => q.type !== 'passage').map((q) => q.marks || 0);
  m.sort((a, b) => b - a);
  return (s.attemptAny ? m.slice(0, s.attemptAny) : m).reduce((n, x) => n + x, 0);
};
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];

/** "sections.1.questions.0.body.options" -> "Q2 (i): ..." */
function problems(detail: unknown): string[] {
  if (!Array.isArray(detail)) return [];
  return (detail as { path?: string; message?: string }[]).map((p) => {
    const m = /^sections\.(\d+)(?:\.questions\.(\d+))?/.exec(p.path ?? '');
    const where = m
      ? `Q${Number(m[1]) + 1}${m[2] ? ` (${ROMAN[Number(m[2])] ?? Number(m[2]) + 1})` : ''}`
      : 'Paper';
    return `${where}: ${p.message ?? 'not valid'}`;
  });
}

export function PaperBuilder({
  endpoint,
  initial,
  maxMarks,
}: {
  endpoint: string;
  initial: PaperContent | null;
  maxMarks: number;
}) {
  const router = useRouter();
  const [paper, setPaper] = useState<PaperContent>(initial ?? { sections: [] });
  const [adding, setAdding] = useState<Record<string, QType>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const total = paper.sections.reduce((n, s) => n + sectionMarks(s), 0);

  const setSections = (f: (s: Section[]) => Section[]) =>
    setPaper((p) => ({ ...p, sections: f(p.sections) }));
  const patchSection = (id: string, patch: Partial<Section>) =>
    setSections((ss) => ss.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const patchQ = (sid: string, qid: string, patch: Partial<Q>) =>
    setSections((ss) =>
      ss.map((s) =>
        s.id === sid
          ? { ...s, questions: s.questions.map((q) => (q.id === qid ? { ...q, ...patch } : q)) }
          : s,
      ),
    );
  const moved = <T,>(xs: T[], at: number, by: number) => {
    const out = [...xs];
    const [x] = out.splice(at, 1);
    out.splice(at + by, 0, x as T);
    return out;
  };

  async function save(): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    const body = {
      ...paper,
      instructions: paper.instructions?.trim() || undefined,
      sections: paper.sections.map((s) => ({
        ...s,
        instructions: s.instructions?.trim() || undefined,
        attemptAny: s.attemptAny || undefined,
        questions: s.questions.map((q) => ({ ...q, body: cleanBody(q.type, q.body) })),
      })),
    };
    const { ok, data } = await send('PUT', endpoint, body);
    setBusy(false);
    if (!ok) {
      const lines = problems(data.detail);
      setMsg({
        ok: false,
        lines: lines.length
          ? lines
          : [messageFor(data.code, { PAPER_LOCKED: 'This paper is submitted and locked.' })],
      });
    }
    return ok;
  }

  async function submit() {
    if (!window.confirm('Submit this paper for review? You cannot change it until it is returned.'))
      return;
    if (!(await save())) return;
    setBusy(true);
    const { ok, data } = await send('POST', `${endpoint}/submit`, {});
    setBusy(false);
    if (ok) router.refresh();
    else
      setMsg({
        ok: false,
        lines: [messageFor(data.code, { PAPER_EMPTY: 'Add at least one question first.' })],
      });
  }

  return (
    <div className="stack">
      <section className="card card-body stack-sm">
        <h2>Paper details</h2>
        <div className="grid-2">
          <label>
            Time allowed (minutes)
            <input
              type="number"
              min={1}
              max={600}
              value={paper.timeMinutes ?? ''}
              onChange={(e) =>
                setPaper({ ...paper, timeMinutes: Number(e.target.value) || undefined })
              }
            />
          </label>
          <p className={total === maxMarks ? 'muted' : 'alert'}>
            Total: <strong>{total}</strong> of {maxMarks} marks
            {total !== maxMarks && ' (the total should match the paper’s maximum marks)'}
          </p>
        </div>
        <label>
          General instructions (optional)
          <textarea
            rows={2}
            maxLength={2000}
            value={paper.instructions ?? ''}
            onChange={(e) => setPaper({ ...paper, instructions: e.target.value })}
          />
        </label>
        <p className="muted">
          Correct answers are optional. Any you give make the answer key, which is never printed on
          the students’ copy.
        </p>
      </section>

      {paper.sections.map((s, si) => (
        <section key={s.id} className="card card-body stack-sm">
          <header className="qe-head">
            <h2>
              Q{si + 1} <span className="muted">({sectionMarks(s)} marks)</span>
            </h2>
            <span className="row">
              <button
                type="button"
                className="btn secondary small"
                aria-label="Move up"
                disabled={si === 0}
                onClick={() => setSections((ss) => moved(ss, si, -1))}
              >
                ↑
              </button>
              <button
                type="button"
                className="btn secondary small"
                aria-label="Move down"
                disabled={si === paper.sections.length - 1}
                onClick={() => setSections((ss) => moved(ss, si, 1))}
              >
                ↓
              </button>
              <button
                type="button"
                className="btn secondary small"
                onClick={() => setSections((ss) => ss.filter((x) => x.id !== s.id))}
              >
                Delete
              </button>
            </span>
          </header>
          <div className="grid-2">
            <label>
              Heading
              <input
                value={s.heading}
                maxLength={300}
                placeholder="e.g. Choose the correct option"
                onChange={(e) => patchSection(s.id, { heading: e.target.value })}
              />
            </label>
            <label>
              Attempt any (optional)
              <input
                type="number"
                min={1}
                max={60}
                value={s.attemptAny ?? ''}
                placeholder="All"
                onChange={(e) =>
                  patchSection(s.id, { attemptAny: Number(e.target.value) || undefined })
                }
              />
            </label>
          </div>
          <label>
            Instructions for this question (optional)
            <input
              value={s.instructions ?? ''}
              maxLength={1000}
              onChange={(e) => patchSection(s.id, { instructions: e.target.value })}
            />
          </label>

          {s.questions.map((q, qi) => (
            <article key={q.id} className="qe">
              <header className="qe-head">
                <strong>
                  ({ROMAN[qi] ?? qi + 1}) <span className="muted">{typeLabel(q.type)}</span>
                </strong>
                <span className="row">
                  <button
                    type="button"
                    className="btn secondary small"
                    aria-label="Move up"
                    disabled={qi === 0}
                    onClick={() => patchSection(s.id, { questions: moved(s.questions, qi, -1) })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn secondary small"
                    aria-label="Move down"
                    disabled={qi === s.questions.length - 1}
                    onClick={() => patchSection(s.id, { questions: moved(s.questions, qi, 1) })}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={() =>
                      patchSection(s.id, { questions: s.questions.filter((x) => x.id !== q.id) })
                    }
                  >
                    Delete
                  </button>
                </span>
              </header>
              <label>
                {q.type === 'passage' ? 'Heading (optional)' : 'Question'}
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={q.prompt}
                  onChange={(e) => patchQ(s.id, q.id, { prompt: e.target.value })}
                />
              </label>
              <BodyEditor
                qid={q.id}
                type={q.type}
                body={q.body}
                onChange={(body) => patchQ(s.id, q.id, { body })}
              />
              {q.type !== 'passage' && (
                <label>
                  Marks
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    step={0.5}
                    value={q.marks}
                    onChange={(e) => patchQ(s.id, q.id, { marks: Number(e.target.value) })}
                  />
                </label>
              )}
            </article>
          ))}

          <div className="row qe-add">
            <select
              aria-label="Type of part question"
              value={adding[s.id] ?? 'mcq'}
              onChange={(e) => setAdding({ ...adding, [s.id]: e.target.value as QType })}
            >
              {TYPES.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn secondary"
              disabled={s.questions.length >= 60}
              onClick={() => {
                const type = adding[s.id] ?? 'mcq';
                patchSection(s.id, {
                  questions: [
                    ...s.questions,
                    { id: newId('q'), type, prompt: '', marks: 1, body: freshBody(type) },
                  ],
                });
              }}
            >
              Add part question
            </button>
          </div>
        </section>
      ))}

      <div>
        <button
          type="button"
          className="btn secondary"
          disabled={paper.sections.length >= 40}
          onClick={() =>
            setSections((ss) => [...ss, { id: newId('s'), heading: '', questions: [] }])
          }
        >
          Add main question (Q{paper.sections.length + 1})
        </button>
      </div>

      {msg && (
        <div role="alert" className={msg.ok ? 'notice' : 'alert'}>
          {msg.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
      )}
      <div className="row">
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={async () => {
            if (await save()) {
              setMsg({ ok: true, lines: ['Saved.'] });
              router.refresh();
            }
          }}
        >
          {busy ? 'Saving…' : 'Save draft'}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={submit}>
          Submit for review
        </button>
      </div>
    </div>
  );
}
