'use client';

import { Media } from '../media';
import { DrawingCanvas, type Stroke } from './drawing-canvas';

/**
 * The controls a student answers a question with, one renderer per question type. It is used by
 * the quiz page and by the teacher's preview, and only ever sees the student view of a question
 * (the server never sends the solution).
 */
export interface SQuestion {
  id: string;
  media?: { id: string; kind: string | null } | null;
  parentId: string | null;
  type: string;
  prompt: string;
  points: number;
  view: Record<string, unknown>;
}
interface Piece {
  id: string;
  text: string;
}
const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const map = (v: unknown): Record<string, string> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : {};

const BLANK = /(\{\{[A-Za-z0-9_]+\}\})/;

/** A question's picture or audio clip, then the control the student answers with. */
export function QuestionInput(props: {
  q: SQuestion;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
}) {
  const { q } = props;
  return (
    <div className="stack-sm">
      {q.media && q.type !== 'drawing' && <Media file={q.media} />}
      <Control {...props} />
    </div>
  );
}

function Control({
  q,
  value,
  onChange,
  disabled,
}: {
  q: SQuestion;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
}) {
  const v = q.view;
  switch (q.type) {
    case 'passage':
      return <p className="quiz-passage">{String(v.text ?? '')}</p>;

    case 'drawing': {
      const strokes = (value as { strokes?: Stroke[] } | undefined)?.strokes ?? [];
      return (
        <DrawingCanvas
          width={Number(v.width ?? 600)}
          height={Number(v.height ?? 400)}
          strokes={strokes}
          readOnly={disabled}
          background={q.media?.kind === 'image' ? q.media.id : null}
          onChange={(s) => onChange({ strokes: s })}
        />
      );
    }

    case 'mcq':
      return (
        <fieldset className="quiz-opts" disabled={disabled}>
          <legend className="sr-only">{q.prompt}</legend>
          {list<Piece>(v.options).map((o) => (
            <label key={o.id} className="check">
              <input
                type="radio"
                name={q.id}
                checked={value === o.id}
                onChange={() => onChange(o.id)}
              />
              {o.text}
            </label>
          ))}
        </fieldset>
      );

    case 'multi': {
      const chosen = list<string>(value);
      return (
        <fieldset className="quiz-opts" disabled={disabled}>
          <legend className="sr-only">{q.prompt} (choose all that apply)</legend>
          {list<Piece>(v.options).map((o) => (
            <label key={o.id} className="check">
              <input
                type="checkbox"
                checked={chosen.includes(o.id)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))
                }
              />
              {o.text}
            </label>
          ))}
        </fieldset>
      );
    }

    case 'true_false':
      return (
        <fieldset className="quiz-opts" disabled={disabled}>
          <legend className="sr-only">{q.prompt}</legend>
          {[
            [true, 'True'],
            [false, 'False'],
          ].map(([val, label]) => (
            <label key={String(val)} className="check">
              <input
                type="radio"
                name={q.id}
                checked={value === val}
                onChange={() => onChange(val)}
              />
              {String(label)}
            </label>
          ))}
        </fieldset>
      );

    case 'short_answer':
      return (
        <input
          type="text"
          aria-label={q.prompt}
          maxLength={500}
          value={typeof value === 'string' ? value : ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      );

    case 'numeric':
      return (
        <div className="row quiz-numeric">
          <input
            type="text"
            inputMode="decimal"
            aria-label={q.prompt}
            maxLength={40}
            value={typeof value === 'string' ? value : ''}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
          {typeof v.unit === 'string' && v.unit && <span className="muted">{v.unit}</span>}
        </div>
      );

    case 'long_answer':
      return (
        <label className="quiz-long">
          <span className="sr-only">{q.prompt}</span>
          <textarea
            rows={6}
            maxLength={20000}
            value={typeof value === 'string' ? value : ''}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
          {typeof v.maxWords === 'number' && (
            <span className="hint">About {v.maxWords} words at most.</span>
          )}
        </label>
      );

    case 'fill_blank': {
      const given = map(value);
      const parts = String(v.text ?? '')
        .split(BLANK)
        .map((s, n) => ({ s, id: `part${n}` }));
      return (
        <p className="quiz-fill">
          {parts.map((p) => {
            const key = p.s.match(/^\{\{(.+)\}\}$/)?.[1];
            return key ? (
              <input
                key={p.id}
                type="text"
                className="quiz-blank"
                aria-label={`Blank ${key}`}
                maxLength={200}
                value={given[key] ?? ''}
                disabled={disabled}
                onChange={(e) => onChange({ ...given, [key]: e.target.value })}
              />
            ) : (
              <span key={p.id}>{p.s}</span>
            );
          })}
        </p>
      );
    }

    case 'matching': {
      const given = map(value);
      const rights = list<Piece>(v.rights);
      return (
        <ul className="quiz-pairs">
          {list<Piece>(v.lefts).map((l) => (
            <li key={l.id}>
              <span>{l.text}</span>
              <select
                aria-label={`Match: ${l.text}`}
                value={given[l.id] ?? ''}
                disabled={disabled}
                onChange={(e) => {
                  const next = { ...given };
                  if (e.target.value) next[l.id] = e.target.value;
                  else delete next[l.id];
                  onChange(next);
                }}
              >
                <option value="">Choose…</option>
                {rights.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.text}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      );
    }

    case 'ordering': {
      const all = list<Piece>(v.items);
      // Until the student reorders, they see the shuffled list; the first move records it.
      const order =
        list<string>(value).length === all.length ? list<string>(value) : all.map((i) => i.id);
      const byId = new Map(all.map((i) => [i.id, i]));
      const move = (at: number, by: number) => {
        const next = [...order];
        const to = at + by;
        if (to < 0 || to >= next.length) return;
        [next[at], next[to]] = [next[to] as string, next[at] as string];
        onChange(next);
      };
      return (
        <ol className="quiz-order">
          {order.map((id, at) => (
            <li key={id}>
              <span>{byId.get(id)?.text}</span>
              <span className="row">
                <button
                  type="button"
                  className="btn secondary small"
                  aria-label={`Move ${byId.get(id)?.text} up`}
                  disabled={disabled || at === 0}
                  onClick={() => move(at, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn secondary small"
                  aria-label={`Move ${byId.get(id)?.text} down`}
                  disabled={disabled || at === order.length - 1}
                  onClick={() => move(at, 1)}
                >
                  ↓
                </button>
              </span>
            </li>
          ))}
        </ol>
      );
    }

    case 'categorize': {
      const given = map(value);
      const buckets = list<{ id: string; name: string }>(v.buckets);
      return (
        <ul className="quiz-pairs">
          {list<Piece>(v.items).map((it) => (
            <li key={it.id}>
              <span>{it.text}</span>
              <select
                aria-label={`Group for: ${it.text}`}
                value={given[it.id] ?? ''}
                disabled={disabled}
                onChange={(e) => {
                  const next = { ...given };
                  if (e.target.value) next[it.id] = e.target.value;
                  else delete next[it.id];
                  onChange(next);
                }}
              >
                <option value="">Choose a group…</option>
                {buckets.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      );
    }

    default:
      return <p className="muted">This question type is not supported here.</p>;
  }
}
