'use client';

import Link from 'next/link';
import { useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';
import { FileField } from '../../../file-field';
import { CampusChoice } from '../../../kit';
import { Pill } from '../../../ui';

const FIELDS = [
  ['title', 'Title'],
  ['author', 'Author'],
  ['publisher', 'Publisher'],
  ['isbn', 'ISBN'],
  ['category', 'Category'],
  ['copies', 'Copies'],
] as const;
type FieldKey = (typeof FIELDS)[number][0];

interface Read {
  headers: string[];
  rows: string[][];
  mapping: Partial<Record<FieldKey, number>>;
}
interface Line {
  row: number;
  title: string;
  isbn: string | null;
  action: 'add' | 'update' | 'unchanged' | 'error';
  copies?: number;
  was?: number;
  message?: string;
}
interface Result {
  total: number;
  add: number;
  update: number;
  unchanged: number;
  errors: number;
  rows: Line[];
  imported: boolean;
}

/** Problems first: they are what needs doing. A very long file shows its first rows only. */
const SHOWN = 200;

const outcome = (l: Line) =>
  l.action === 'error'
    ? (l.message ?? 'Cannot be imported')
    : l.action === 'add'
      ? `Add · ${l.copies} ${l.copies === 1 ? 'copy' : 'copies'}`
      : l.action === 'unchanged'
        ? 'No change'
        : l.was === l.copies
          ? 'Details updated'
          : `Copies ${l.was} → ${l.copies}`;

export function BookImporter() {
  const [file, setFile] = useState<Read | null>(null);
  const [mapping, setMapping] = useState<Read['mapping']>({});
  const [campusId, setCampusId] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function read(picked: File | undefined) {
    setProblem(null);
    setFile(null);
    setResult(null);
    if (!picked) return;
    // A dropped file is not held to `accept`, and the server would read anything as text.
    if (!/\.(csv|xlsx)$/i.test(picked.name))
      return setProblem('That file could not be read. Upload a CSV or Excel (.xlsx) file.');
    setBusy(true);
    try {
      const res = await fetch('/api/library/import/read', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: picked,
      });
      const data = (await res.json().catch(() => ({}))) as Read & {
        code?: string;
        detail?: unknown;
      };
      if (!res.ok)
        return setProblem(
          res.status === 413
            ? 'That file is too large. A file of up to 5 MB can be imported: split it.'
            : (fieldProblems(data, { file: 'the file' }) ??
                messageFor(data, {
                  UNSUPPORTED_MEDIA_TYPE:
                    'That file cannot be read. Upload an Excel (.xlsx) or CSV file.',
                })),
        );
      setFile(data);
      setMapping(data.mapping);
    } catch {
      setProblem('The file could not be sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function run(dryRun: boolean) {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    const rows = file.rows.map((r) =>
      Object.fromEntries(
        FIELDS.flatMap(([key]) => {
          const column = mapping[key];
          return column === undefined ? [] : [[key, r[column] ?? '']];
        }),
      ),
    );
    const res = await send('POST', '/library/import', {
      rows,
      dryRun,
      ...(campusId ? { campusId } : {}),
    });
    setBusy(false);
    if (!res.ok)
      return setProblem(
        fieldProblems(res.data, { rows: 'the file' }) ?? messageFor(res.data.code as string),
      );
    setResult(res.data as unknown as Result);
  }

  const done = result?.imported ? result : null;
  const ready = result && !result.imported ? result : null;
  const lines = result
    ? [...result.rows]
        .sort(
          (a, b) => Number(b.action === 'error') - Number(a.action === 'error') || a.row - b.row,
        )
        .slice(0, SHOWN)
    : [];

  return (
    <div className="stack">
      <section className="card">
        <div className="card-body stack-sm">
          <h2>1. Choose the file</h2>
          <p>
            Excel (.xlsx) or CSV, up to 2000 books at a time. <b>Copies</b> is the total the library
            holds, so importing the same file again changes nothing.
          </p>
          <p className="row wrap">
            <a className="btn secondary small" href="/api/library/import/template?format=xlsx">
              Download the template (Excel)
            </a>
            <a className="btn secondary small" href="/api/library/import/template?format=csv">
              Template (CSV)
            </a>
          </p>
          <FileField
            drop="Excel (.xlsx) or CSV"
            aria-label="Excel or CSV file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            busy={busy && !file}
            disabled={busy}
            onChange={(e) => {
              void read(e.target.files?.[0]);
              // So that the same file, once corrected, can be chosen again.
              e.target.value = '';
            }}
          />
        </div>
      </section>

      {file && !done && (
        <section className="card">
          <form
            className="card-body stack-sm form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(true);
            }}
          >
            <h2>2. Which column is which</h2>
            <p className="muted">
              {file.rows.length} {file.rows.length === 1 ? 'book' : 'books'} in the file. We have
              matched what we could by name.
            </p>
            <div className="grid-2">
              {FIELDS.map(([key, label]) => (
                <label key={key}>
                  {label}
                  <select
                    required={key === 'title'}
                    value={mapping[key] ?? ''}
                    onChange={(e) => {
                      setMapping({
                        ...mapping,
                        [key]: e.target.value === '' ? undefined : Number(e.target.value),
                      });
                      setResult(null);
                    }}
                  >
                    <option value="">Not in the file</option>
                    {file.headers.map((h, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div
              onChange={(e) => {
                setCampusId((e.target as unknown as HTMLSelectElement).value);
                setResult(null);
              }}
            >
              <CampusChoice kind="one" />
            </div>
            <div className="row">
              <button type="submit" className="btn" disabled={busy}>
                {busy ? 'Checking…' : 'Check the file'}
              </button>
            </div>
          </form>
        </section>
      )}

      {problem && (
        <p role="alert" className="alert">
          {problem}
        </p>
      )}

      {result && (
        <section className="card">
          <div className="card-body stack-sm">
            <h2>{done ? 'Imported' : '3. Check before importing'}</h2>
            <p className="row wrap">
              <Pill tone="ok">
                {result.add} {done ? 'added' : 'new'}
              </Pill>
              <Pill>
                {result.update} {done ? 'updated' : 'to update'}
              </Pill>
              <Pill>{result.unchanged} unchanged</Pill>
              {result.errors > 0 && <Pill tone="warn">{result.errors} cannot be imported</Pill>}
            </p>
            <p className="hint">
              Rows are numbered from the first book, not counting the line of column names.
            </p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Title</th>
                    <th>ISBN</th>
                    <th>{done ? 'What happened' : 'What will happen'}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.row}>
                      <td>{l.row}</td>
                      <td>{l.title || '—'}</td>
                      <td>{l.isbn ?? '—'}</td>
                      <td className={l.action === 'error' ? 'danger-text' : undefined}>
                        {done && l.action === 'error' ? `Left out: ${l.message}` : outcome(l)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {result.rows.length > lines.length && (
              <p className="muted">And {result.rows.length - lines.length} more rows.</p>
            )}
            {ready && (
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  disabled={busy || ready.add + ready.update === 0}
                  onClick={() => void run(false)}
                >
                  {busy
                    ? 'Importing…'
                    : ready.add + ready.update === 0
                      ? 'Nothing to import'
                      : `Import ${ready.add + ready.update} ${ready.add + ready.update === 1 ? 'book' : 'books'}`}
                </button>
              </div>
            )}
            {done && (
              <p>
                <Link className="btn" href="/academics/library">
                  See the catalogue
                </Link>
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
