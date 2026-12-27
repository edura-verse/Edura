'use client';

import type { ReactNode } from 'react';
import type { QType } from '../../../../../lib/quiz';

/** The shape of every question body in one type; each editor uses only its own fields. */
export interface Body {
  options?: { id: string; text: string }[];
  correctId?: string;
  correctIds?: string[];
  correct?: boolean;
  accepted?: string[];
  caseSensitive?: boolean;
  text?: string;
  blanks?: Record<string, { accepted: string[] }>;
  answer?: number;
  tolerance?: number;
  unit?: string;
  maxWords?: number;
  rubric?: string;
  pairs?: { id: string; left: string; right: string }[];
  items?: { id: string; text: string; bucketId?: string }[];
  buckets?: { id: string; name: string }[];
  width?: number;
  height?: number;
}

let seq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${seq++}`;
const row = (p: string) => ({ id: newId(p), text: '' });

export function defaultBody(type: QType): Body {
  switch (type) {
    case 'mcq': {
      const options = [row('o'), row('o')];
      return { options, correctId: options[0]?.id };
    }
    case 'multi':
      return { options: [row('o'), row('o')], correctIds: [] };
    case 'true_false':
      return { correct: true };
    case 'short_answer':
      return { accepted: [''] };
    case 'fill_blank':
      return { text: '', blanks: {} };
    case 'numeric':
      return { answer: 0, tolerance: 0 };
    case 'matching':
      return {
        pairs: [
          { id: newId('p'), left: '', right: '' },
          { id: newId('p'), left: '', right: '' },
        ],
      };
    case 'ordering':
      return { items: [row('i'), row('i')] };
    case 'categorize': {
      const buckets = [
        { id: newId('b'), name: '' },
        { id: newId('b'), name: '' },
      ];
      return {
        buckets,
        items: [
          { ...row('x'), bucketId: buckets[0]?.id },
          { ...row('x'), bucketId: buckets[0]?.id },
        ],
      };
    }
    case 'passage':
      return { text: '' };
    case 'drawing':
      return { width: 600, height: 400 };
    default:
      return {};
  }
}

/** Drops blank rows and normalises a body for saving. The server validates it again. */
export function cleanBody(type: QType, b: Body): Body {
  const lines = (xs?: string[]) => (xs ?? []).map((x) => x.trim()).filter(Boolean);
  switch (type) {
    case 'mcq':
    case 'multi': {
      const options = (b.options ?? []).filter((o) => o.text.trim());
      const keep = new Set(options.map((o) => o.id));
      return type === 'mcq'
        ? { options, correctId: b.correctId && keep.has(b.correctId) ? b.correctId : '' }
        : { options, correctIds: (b.correctIds ?? []).filter((id) => keep.has(id)) };
    }
    case 'short_answer':
      return { accepted: lines(b.accepted), caseSensitive: b.caseSensitive || undefined };
    case 'fill_blank':
      return {
        text: b.text ?? '',
        blanks: Object.fromEntries(
          Object.entries(b.blanks ?? {}).map(([k, v]) => [k, { accepted: lines(v.accepted) }]),
        ),
      };
    case 'matching':
      return { pairs: (b.pairs ?? []).filter((p) => p.left.trim() && p.right.trim()) };
    case 'ordering':
      return { items: (b.items ?? []).filter((i) => i.text.trim()) };
    case 'categorize': {
      const buckets = (b.buckets ?? []).filter((x) => x.name.trim());
      const keep = new Set(buckets.map((x) => x.id));
      return {
        buckets,
        items: (b.items ?? []).filter((i) => i.text.trim() && i.bucketId && keep.has(i.bucketId)),
      };
    }
    case 'numeric':
      return {
        answer: Number(b.answer ?? 0),
        tolerance: Number(b.tolerance ?? 0),
        unit: b.unit?.trim() || undefined,
      };
    case 'drawing':
      return { width: Number(b.width ?? 600), height: Number(b.height ?? 400) };
    case 'long_answer':
      return {
        maxWords: b.maxWords ? Number(b.maxWords) : undefined,
        rubric: b.rubric?.trim() || undefined,
      };
    default:
      return b;
  }
}

const BLANK = /\{\{([A-Za-z0-9_]{1,20})\}\}/g;

/** One list-of-rows editor used by options, items, pairs and buckets. */
function Rows<T extends { id: string }>({
  rows,
  onChange,
  make,
  max,
  min = 2,
  children,
  noun,
  disabled,
}: {
  rows: T[];
  onChange: (rows: T[]) => void;
  make: () => T;
  max: number;
  min?: number;
  children: (row: T, set: (patch: Partial<T>) => void, index: number) => ReactNode;
  noun: string;
  disabled?: boolean;
}) {
  return (
    <div className="stack-sm">
      {rows.map((r, i) => (
        <div key={r.id} className="qe-row">
          {children(
            r,
            (patch) => onChange(rows.map((x) => (x.id === r.id ? { ...x, ...patch } : x))),
            i,
          )}
          <button
            type="button"
            className="btn secondary small"
            aria-label={`Remove ${noun} ${i + 1}`}
            disabled={disabled || rows.length <= min}
            onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
          >
            Remove
          </button>
        </div>
      ))}
      <div>
        <button
          type="button"
          className="btn secondary small"
          disabled={disabled || rows.length >= max}
          onClick={() => onChange([...rows, make()])}
        >
          Add {noun}
        </button>
      </div>
    </div>
  );
}

export function BodyEditor({
  qid,
  type,
  body,
  onChange,
  disabled,
}: {
  /** Unique per question, so radio groups of different questions never join up. */
  qid: string;
  type: QType;
  body: Body;
  onChange: (b: Body) => void;
  disabled?: boolean;
}) {
  const set = (patch: Body) => onChange({ ...body, ...patch });

  switch (type) {
    case 'mcq':
    case 'multi': {
      const multi = type === 'multi';
      return (
        <Rows
          rows={body.options ?? []}
          onChange={(options) => set({ options })}
          make={() => row('o')}
          max={8}
          noun="option"
          disabled={disabled}
        >
          {(o, patch, i) => (
            <>
              <input
                type={multi ? 'checkbox' : 'radio'}
                className="qe-correct"
                name={`correct-${qid}`}
                aria-label={`Option ${i + 1} is correct`}
                disabled={disabled}
                checked={multi ? (body.correctIds ?? []).includes(o.id) : body.correctId === o.id}
                onChange={(e) =>
                  multi
                    ? set({
                        correctIds: e.target.checked
                          ? [...(body.correctIds ?? []), o.id]
                          : (body.correctIds ?? []).filter((x) => x !== o.id),
                      })
                    : set({ correctId: o.id })
                }
              />
              <input
                type="text"
                aria-label={`Option ${i + 1}`}
                placeholder={`Option ${i + 1}`}
                maxLength={500}
                disabled={disabled}
                value={o.text}
                onChange={(e) => patch({ text: e.target.value })}
              />
            </>
          )}
        </Rows>
      );
    }

    case 'true_false':
      return (
        <label>
          Correct answer
          <select
            disabled={disabled}
            value={body.correct ? 'true' : 'false'}
            onChange={(e) => set({ correct: e.target.value === 'true' })}
          >
            <option value="true">True</option>
            <option value="false">False</option>
          </select>
        </label>
      );

    case 'short_answer':
      return (
        <div className="stack-sm">
          <label>
            Accepted answers (one per line)
            <textarea
              rows={3}
              disabled={disabled}
              value={(body.accepted ?? []).join('\n')}
              onChange={(e) => set({ accepted: e.target.value.split('\n') })}
            />
          </label>
          <label className="check">
            <input
              className="switch"
              type="checkbox"
              disabled={disabled}
              checked={Boolean(body.caseSensitive)}
              onChange={(e) => set({ caseSensitive: e.target.checked })}
            />
            Capital letters must match
          </label>
        </div>
      );

    case 'fill_blank': {
      const keys = [...new Set([...(body.text ?? '').matchAll(BLANK)].map((m) => m[1] as string))];
      return (
        <div className="stack-sm">
          <label>
            Text with blanks, written like {'{{1}}'}, {'{{2}}'}
            <textarea
              rows={3}
              disabled={disabled}
              value={body.text ?? ''}
              onChange={(e) => {
                const text = e.target.value;
                const found = [...text.matchAll(BLANK)].map((m) => m[1] as string);
                const blanks = Object.fromEntries(
                  found.map((k) => [k, body.blanks?.[k] ?? { accepted: [''] }]),
                );
                set({ text, blanks });
              }}
            />
          </label>
          {keys.map((k) => (
            <label key={k}>
              Accepted answers for blank {k} (one per line)
              <textarea
                rows={2}
                disabled={disabled}
                value={(body.blanks?.[k]?.accepted ?? []).join('\n')}
                onChange={(e) =>
                  set({ blanks: { ...body.blanks, [k]: { accepted: e.target.value.split('\n') } } })
                }
              />
            </label>
          ))}
        </div>
      );
    }

    case 'numeric':
      return (
        <div className="grid-2">
          <label>
            Correct answer
            <input
              type="number"
              step="any"
              disabled={disabled}
              value={body.answer ?? 0}
              onChange={(e) => set({ answer: Number(e.target.value) })}
            />
          </label>
          <label>
            Allowed difference (±)
            <input
              type="number"
              step="any"
              min={0}
              disabled={disabled}
              value={body.tolerance ?? 0}
              onChange={(e) => set({ tolerance: Number(e.target.value) })}
            />
          </label>
          <label>
            Unit shown after the box (optional)
            <input
              type="text"
              maxLength={20}
              disabled={disabled}
              value={body.unit ?? ''}
              onChange={(e) => set({ unit: e.target.value })}
            />
          </label>
        </div>
      );

    case 'long_answer':
      return (
        <div className="stack-sm">
          <p className="hint">Students write freely. You mark these answers yourself.</p>
          <label>
            Marking guide (students never see it)
            <textarea
              rows={2}
              maxLength={2000}
              disabled={disabled}
              value={body.rubric ?? ''}
              onChange={(e) => set({ rubric: e.target.value })}
            />
          </label>
          <label>
            Suggested word limit (optional)
            <input
              type="number"
              min={1}
              max={5000}
              disabled={disabled}
              value={body.maxWords ?? ''}
              onChange={(e) =>
                set({ maxWords: e.target.value ? Number(e.target.value) : undefined })
              }
            />
          </label>
        </div>
      );

    case 'matching':
      return (
        <Rows
          rows={body.pairs ?? []}
          onChange={(pairs) => set({ pairs })}
          make={() => ({ id: newId('p'), left: '', right: '' })}
          max={12}
          noun="pair"
          disabled={disabled}
        >
          {(p, patch, i) => (
            <>
              <input
                type="text"
                aria-label={`Pair ${i + 1}, left`}
                placeholder="Left"
                maxLength={500}
                disabled={disabled}
                value={p.left}
                onChange={(e) => patch({ left: e.target.value })}
              />
              <input
                type="text"
                aria-label={`Pair ${i + 1}, matching right`}
                placeholder="Matches with"
                maxLength={500}
                disabled={disabled}
                value={p.right}
                onChange={(e) => patch({ right: e.target.value })}
              />
            </>
          )}
        </Rows>
      );

    case 'ordering':
      return (
        <div className="stack-sm">
          <p className="hint">List the items in the correct order. Students see them shuffled.</p>
          <Rows
            rows={body.items ?? []}
            onChange={(items) => set({ items })}
            make={() => row('i')}
            max={12}
            noun="item"
            disabled={disabled}
          >
            {(it, patch, i) => (
              <input
                type="text"
                aria-label={`Item ${i + 1}`}
                placeholder={`Item ${i + 1}`}
                maxLength={500}
                disabled={disabled}
                value={it.text}
                onChange={(e) => patch({ text: e.target.value })}
              />
            )}
          </Rows>
        </div>
      );

    case 'categorize': {
      const buckets = body.buckets ?? [];
      return (
        <div className="stack">
          <div className="stack-sm">
            <strong>Groups</strong>
            <Rows
              rows={buckets}
              onChange={(next) => set({ buckets: next })}
              make={() => ({ id: newId('b'), name: '' })}
              max={6}
              noun="group"
              disabled={disabled}
            >
              {(b, patch, i) => (
                <input
                  type="text"
                  aria-label={`Group ${i + 1}`}
                  placeholder={`Group ${i + 1}`}
                  maxLength={500}
                  disabled={disabled}
                  value={b.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              )}
            </Rows>
          </div>
          <div className="stack-sm">
            <strong>Items and the group each belongs to</strong>
            <Rows
              rows={body.items ?? []}
              onChange={(items) => set({ items })}
              make={() => ({ ...row('x'), bucketId: buckets[0]?.id })}
              max={24}
              noun="item"
              disabled={disabled}
            >
              {(it, patch, i) => (
                <>
                  <input
                    type="text"
                    aria-label={`Item ${i + 1}`}
                    placeholder={`Item ${i + 1}`}
                    maxLength={500}
                    disabled={disabled}
                    value={it.text}
                    onChange={(e) => patch({ text: e.target.value })}
                  />
                  <select
                    aria-label={`Group of item ${i + 1}`}
                    disabled={disabled}
                    value={it.bucketId ?? ''}
                    onChange={(e) => patch({ bucketId: e.target.value })}
                  >
                    {buckets.map((b, n) => (
                      <option key={b.id} value={b.id}>
                        {b.name || `Group ${n + 1}`}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </Rows>
          </div>
        </div>
      );
    }

    case 'drawing':
      return (
        <div className="grid-2">
          <p className="hint span-2">
            Students draw with a pen. If you add an image to this question, they draw on top of it
            (to label or annotate it). You mark drawings yourself.
          </p>
          <label>
            Canvas width
            <input
              type="number"
              min={200}
              max={1200}
              disabled={disabled}
              value={body.width ?? 600}
              onChange={(e) => set({ width: Number(e.target.value) })}
            />
          </label>
          <label>
            Canvas height
            <input
              type="number"
              min={150}
              max={900}
              disabled={disabled}
              value={body.height ?? 400}
              onChange={(e) => set({ height: Number(e.target.value) })}
            />
          </label>
        </div>
      );

    case 'passage':
      return (
        <label>
          Passage text. Add questions to it with “Part of passage” on each question below it.
          <textarea
            rows={5}
            maxLength={8000}
            disabled={disabled}
            value={body.text ?? ''}
            onChange={(e) => set({ text: e.target.value })}
          />
        </label>
      );

    default:
      return null;
  }
}
