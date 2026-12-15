'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../lib/client';
import { type Field, FieldInput } from '../kit';

/** One column of the lines table. */
export interface LineCol {
  name: string;
  label: string;
  type?: 'number' | 'text' | 'select' | 'list';
  options?: { value: string; label: string }[];
  /** Rupees typed by the person, sent as paisa. */
  money?: boolean;
  min?: number;
  required?: boolean;
  placeholder?: string;
}
/** A starting row. `fixed` values are sent as they are (ids) and their column is not shown. */
export interface LineRow {
  label?: string;
  fixed?: Record<string, string | number>;
  values?: Record<string, string>;
  hint?: string;
}

/**
 * A form with a few ordinary fields on top and a table of lines below (a purchase order, a goods
 * receipt, a stock count). Sends one JSON body: the fields, plus `lines: [...]`. The backend
 * validates everything again; a repeat of the same submission carries the same idempotency key.
 */
export function LinesForm({
  endpoint,
  head,
  cols,
  initial,
  submit,
  goto,
  extra,
  linesKey = 'lines',
  canAdd = true,
  addLabel = 'Add a line',
  idempotent = false,
  done = 'Saved.',
  emptyError = 'Add at least one line.',
  skipBlank = false,
  allowEmpty = false,
  method = 'POST',
}: {
  endpoint: string;
  head: Field[];
  cols: LineCol[];
  initial: LineRow[];
  submit: string;
  goto?: string;
  extra?: Record<string, unknown>;
  linesKey?: string;
  canAdd?: boolean;
  addLabel?: string;
  idempotent?: boolean;
  done?: string;
  emptyError?: string;
  /** Rows where every typed column is empty are left out (a count where some items were not counted). */
  skipBlank?: boolean;
  /** No lines is fine (a requisition for something not itemised): `lines` is then left out. */
  allowEmpty?: boolean;
  method?: 'POST' | 'PATCH';
}) {
  const router = useRouter();
  const [rows, setRows] = useState<(LineRow & { id: number })[]>(
    initial.map((r, i) => ({ ...r, id: i })),
  );
  const next = useRef(initial.length);
  const key = useRef<string>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (id: number, name: string, v: string) =>
    setRows((rs) =>
      rs.map((r) => (r.id === id ? { ...r, values: { ...r.values, [name]: v } } : r)),
    );

  const convert = (c: LineCol, raw: string): unknown => {
    if (c.type === 'number') return c.money ? Math.round(Number(raw) * 100) : Number(raw);
    if (c.type === 'list')
      return raw
        .split(/[\n,]/)
        .map((x) => x.trim())
        .filter(Boolean);
    return raw;
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const body: Record<string, unknown> = { ...extra };
    for (const fd of head) {
      if (fd.type === 'checkbox') body[fd.name] = f.get(fd.name) === 'on';
      else {
        const raw = String(f.get(fd.name) ?? '').trim();
        if (raw === '') continue;
        body[fd.name] =
          fd.type === 'number' ? (fd.money ? Math.round(Number(raw) * 100) : Number(raw)) : raw;
      }
    }
    const lines: Record<string, unknown>[] = [];
    for (const r of rows) {
      const line: Record<string, unknown> = { ...r.fixed };
      let typed = 0;
      for (const c of cols) {
        if (r.fixed && c.name in r.fixed) continue;
        const raw = (r.values?.[c.name] ?? '').trim();
        if (raw === '') continue;
        typed++;
        line[c.name] = convert(c, raw);
      }
      if (skipBlank && typed === 0) continue;
      lines.push(line);
    }
    if (!lines.length && !allowEmpty) {
      setBusy(false);
      setMsg({ ok: false, text: emptyError });
      return;
    }
    if (lines.length) body[linesKey] = lines;
    if (idempotent) {
      key.current ||= crypto.randomUUID();
      body.idempotencyKey = key.current;
    }
    const res = await send(method, endpoint, body);
    setBusy(false);
    if (res.ok) {
      setMsg({ ok: true, text: done });
      if (goto) router.push(goto.replace('{id}', String(res.data.id ?? '')));
      else router.refresh();
    } else {
      setMsg({
        ok: false,
        text: fieldProblems(res.data, {}) ?? messageFor(res.data),
      });
    }
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      {head.map((fd) => (
        <FieldInput key={fd.name} fd={fd} />
      ))}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Line</th>
              {cols.map((c) => (
                <th key={c.name}>{c.label}</th>
              ))}
              {canAdd && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td>
                  <span className="cell-stack">
                    {r.label ?? `Line ${i + 1}`}
                    {r.hint && <small>{r.hint}</small>}
                  </span>
                </td>
                {cols.map((c) => {
                  if (r.fixed && c.name in r.fixed) return <td key={c.name}>—</td>;
                  const v = r.values?.[c.name] ?? '';
                  const id = `l${r.id}-${c.name}`;
                  return (
                    <td key={c.name}>
                      {c.type === 'select' ? (
                        <select
                          id={id}
                          aria-label={`${c.label}, line ${i + 1}`}
                          value={v}
                          onChange={(e) => set(r.id, c.name, e.target.value)}
                        >
                          <option value="">Choose…</option>
                          {(c.options ?? []).map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={id}
                          aria-label={`${c.label}, line ${i + 1}`}
                          type={c.type === 'number' ? 'number' : 'text'}
                          min={c.min}
                          step={c.money ? '0.01' : undefined}
                          placeholder={c.placeholder}
                          value={v}
                          onChange={(e) => set(r.id, c.name, e.target.value)}
                        />
                      )}
                    </td>
                  );
                })}
                {canAdd && (
                  <td className="actions">
                    {r.fixed ? null : (
                      <button
                        type="button"
                        className="btn small secondary"
                        onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}
                        aria-label={`Remove line ${i + 1}`}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canAdd && (
        <div className="row">
          <button
            type="button"
            className="btn secondary small"
            onClick={() => setRows((rs) => [...rs, { id: next.current++, values: {} }])}
          >
            {addLabel}
          </button>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Saving…' : submit}
        </button>
      </div>
    </form>
  );
}
