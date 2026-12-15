'use client';

import { type ReactNode, useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { type QType, typeLabel } from '../../../lib/quiz';
import { type Body, BodyEditor, cleanBody } from '../assessments/[id]/quiz/question-editor';

// os-s9: edit a finished generation. Lesson plans and the assistant kinds are edited as text (every
// text box of the output); worksheets and exam questions use the same answer editors as the quiz
// builder. The server checks the result again against the kind's rules before saving.

type V = unknown;
interface Q {
  id: string;
  type: string;
  prompt: string;
  marks: number;
  difficulty?: string;
  body: Body;
}
interface QSet {
  title: string;
  instructions: string;
  warnings?: string[];
  questions: Q[];
}

const human = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

/** Trims every text and drops blank lines, so the server sees what the person meant. */
function tidy(v: V): V {
  if (typeof v === 'string') return v.trim();
  if (Array.isArray(v)) {
    const out = v.map(tidy);
    return out.every((x) => typeof x === 'string') ? out.filter(Boolean) : out;
  }
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x)]));
  return v;
}

function Tree({ v, set, name }: { v: V; set: (v: V) => void; name: string }): ReactNode {
  if (typeof v === 'string')
    return (
      <label>
        {name}
        <textarea
          rows={v.length > 80 || v.includes('\n') ? 3 : 1}
          value={v}
          onChange={(e) => set(e.target.value)}
        />
      </label>
    );
  if (typeof v === 'number')
    return (
      <label>
        {name}
        <input type="number" value={v} onChange={(e) => set(Number(e.target.value))} />
      </label>
    );
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x === 'string'))
      return (
        <label>
          {name} <span className="hint">one on each line</span>
          <textarea
            rows={Math.min(10, v.length + 1)}
            value={v.join('\n')}
            onChange={(e) => set(e.target.value.split('\n'))}
          />
        </label>
      );
    return (
      <>
        {v.map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items have no stable key and are not reordered
          <fieldset key={i} className="stack-sm">
            <legend>
              {name} {i + 1}
            </legend>
            <Tree v={item} set={(x) => set(v.map((y, at) => (at === i ? x : y)))} name={name} />
            <div className="row">
              <button
                type="button"
                className="btn small secondary danger-text"
                onClick={() => set(v.filter((_, at) => at !== i))}
              >
                Remove
              </button>
            </div>
          </fieldset>
        ))}
      </>
    );
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, V>;
    return (
      <>
        {Object.entries(o)
          .filter(([k]) => k !== 'id')
          .map(([k, x]) => (
            <Tree key={k} v={x} set={(n) => set({ ...o, [k]: n })} name={human(k)} />
          ))}
      </>
    );
  }
  return null;
}

function Questions({ v, set }: { v: QSet; set: (v: QSet) => void }) {
  const patch = (id: string, p: Partial<Q>) =>
    set({ ...v, questions: v.questions.map((q) => (q.id === id ? { ...q, ...p } : q)) });
  return (
    <>
      <label>
        Title
        <input value={v.title} onChange={(e) => set({ ...v, title: e.target.value })} />
      </label>
      <label>
        Instructions
        <textarea
          rows={2}
          value={v.instructions}
          onChange={(e) => set({ ...v, instructions: e.target.value })}
        />
      </label>
      {v.questions.map((q, i) => (
        <fieldset key={q.id} className="stack-sm">
          <legend>
            Question {i + 1}: {typeLabel(q.type)}
          </legend>
          <label>
            {q.type === 'fill_blank' ? 'Extra wording (optional)' : 'Question'}
            <textarea
              rows={2}
              value={q.prompt}
              onChange={(e) => patch(q.id, { prompt: e.target.value })}
            />
          </label>
          <BodyEditor
            qid={q.id}
            type={q.type as QType}
            body={q.body}
            onChange={(body) => patch(q.id, { body })}
          />
          <div className="grid-2">
            <label>
              Marks
              <input
                type="number"
                min={0.5}
                max={1000}
                step={0.5}
                value={q.marks}
                onChange={(e) => patch(q.id, { marks: Number(e.target.value) })}
              />
            </label>
            <label>
              Difficulty
              <select
                value={q.difficulty ?? ''}
                onChange={(e) => patch(q.id, { difficulty: e.target.value || undefined })}
              >
                <option value="">Not set</option>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </label>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn small secondary danger-text"
              disabled={v.questions.length < 2}
              onClick={() => set({ ...v, questions: v.questions.filter((x) => x.id !== q.id) })}
            >
              Remove this question
            </button>
          </div>
        </fieldset>
      ))}
    </>
  );
}

const isQuestions = (kind: string) => kind === 'worksheet' || kind === 'exam_questions';

export function OutputEditor({
  id,
  kind,
  title,
  output,
  onDone,
}: {
  id: string;
  kind: string;
  title: string;
  output: unknown;
  onDone: () => void;
}) {
  const [name, setName] = useState(title);
  const [value, setValue] = useState<V>(() => structuredClone(output));
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[]>([]);

  async function save() {
    setBusy(true);
    setLines([]);
    let out = tidy(value);
    if (isQuestions(kind)) {
      const s = out as QSet;
      out = {
        ...s,
        questions: s.questions.map((q) => ({ ...q, body: cleanBody(q.type as QType, q.body) })),
      };
    }
    const res = await send('PATCH', `/ai-tools/generations/${id}`, {
      title: name.trim(),
      output: out,
    });
    setBusy(false);
    if (res.ok) return onDone();
    const detail = Array.isArray(res.data.detail)
      ? (res.data.detail as { path?: string; message?: string }[])
          .map(
            (d) => `${String(d.path ?? '').replace(/^output\./, '')}: ${d.message ?? 'not valid'}`,
          )
          .slice(0, 6)
      : [];
    setLines(detail.length ? detail : [messageFor(res.data)]);
  }

  return (
    <div className="stack">
      <section className="card card-body stack-sm">
        <label>
          Name in Saved Generations
          <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </label>
        {isQuestions(kind) ? (
          <Questions v={value as QSet} set={setValue} />
        ) : (
          <Tree v={value} set={setValue} name="" />
        )}
      </section>
      {lines.length > 0 && (
        <div role="alert" className="alert">
          <p>These need fixing before it can be saved:</p>
          <ul>
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className="btn secondary" disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
