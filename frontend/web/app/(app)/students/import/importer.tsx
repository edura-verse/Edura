'use client';

import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { parseCsv } from '../../../../lib/csv';

const COLUMNS = ['name', 'username', 'guardian_name', 'guardian_email', 'guardian_phone'] as const;
const TEMPLATE = `${COLUMNS.join(',')}\nAmna Khan,amna.khan,Imran Khan,imran@example.com,0300 1234567\n`;
const MAX = 300;

interface Check {
  valid: number;
  errors: { row: number; field?: string; message: string }[];
  created: {
    row: number;
    name: string;
    username: string;
    tempPassword: string;
    guardianTempPassword: string | null;
  }[];
}

export function Importer() {
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);

  async function read(file: File | undefined) {
    setResult(null);
    setRows(null);
    setProblem(null);
    if (!file) return;
    const table = parseCsv(await file.text());
    const header = (table[0] ?? []).map((h) =>
      h
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_'),
    );
    const missing = COLUMNS.filter((c) => !header.includes(c));
    if (missing.length)
      return setProblem(
        `The first row must name these columns: ${COLUMNS.join(', ')}. Missing: ${missing.join(', ')}.`,
      );
    const body = table.slice(1);
    if (body.length === 0) return setProblem('The file has no students in it.');
    if (body.length > MAX)
      return setProblem(
        `A file can hold up to ${MAX} students at a time (this one has ${body.length}). Split it and import in parts.`,
      );
    const at = (r: string[], c: string) => (r[header.indexOf(c)] ?? '').trim();
    setRows(
      body.map((r) => ({
        name: at(r, 'name'),
        username: at(r, 'username'),
        guardian: {
          name: at(r, 'guardian_name'),
          email: at(r, 'guardian_email'),
          phone: at(r, 'guardian_phone'),
        },
      })),
    );
  }

  async function run(dryRun: boolean) {
    setBusy(true);
    setProblem(null);
    const { ok, data } = await send('POST', '/student-tools/import/students', { rows, dryRun });
    setBusy(false);
    if (!ok) return setProblem(messageFor(data.code as string | undefined));
    setResult(data as unknown as Check);
    if (!dryRun) setRows(null);
  }

  const download = () => {
    const csv = [
      'name,username,temporary_password,guardian_temporary_password',
      ...(result?.created ?? []).map((c) =>
        [c.name, c.username, c.tempPassword, c.guardianTempPassword ?? '']
          .map((v) => `"${v.replace(/"/g, '""')}"`)
          .join(','),
      ),
    ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'new-student-passwords.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="stack quiz-form">
      <section className="card">
        <div className="card-body stack-sm">
          <p>
            Columns: <code>{COLUMNS.join(', ')}</code>. The phone must be a Pakistani mobile number.{' '}
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
              download="students-template.csv"
            >
              Download a template
            </a>
            .
          </p>
          <label>
            CSV file
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void read(e.target.files?.[0])}
            />
          </label>
          {problem && (
            <p role="alert" className="alert">
              {problem}
            </p>
          )}
          {rows && !result && (
            <div className="row">
              <span>
                {rows.length} student{rows.length === 1 ? '' : 's'} read.
              </span>
              <button type="button" className="btn" disabled={busy} onClick={() => run(true)}>
                {busy ? 'Checking…' : 'Check the file'}
              </button>
            </div>
          )}
        </div>
      </section>

      {result && result.created.length === 0 && (
        <section className="card">
          <div className="card-body stack-sm">
            <p role="status" className={result.errors.length ? 'status warn' : 'status ok'}>
              {result.valid} row{result.valid === 1 ? '' : 's'} can be added
              {result.errors.length
                ? `; ${result.errors.length} problem${result.errors.length === 1 ? '' : 's'} to fix`
                : ''}
              .
            </p>
            {result.errors.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Field</th>
                      <th>Problem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.errors.map((e) => (
                      <tr key={`${e.row}-${e.field}-${e.message}`}>
                        <td>{e.row + 1}</td>
                        <td>{e.field ?? ''}</td>
                        <td>{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows && result.valid > 0 && (
              <div className="row">
                <button type="button" className="btn" disabled={busy} onClick={() => run(false)}>
                  {busy ? 'Adding…' : `Add ${result.valid} student${result.valid === 1 ? '' : 's'}`}
                </button>
                {result.errors.length > 0 && (
                  <span className="muted">The rows with problems are skipped.</span>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {result && result.created.length > 0 && (
        <section className="card">
          <div className="card-body stack-sm">
            <p role="status" className="status ok">
              Added {result.created.length} student{result.created.length === 1 ? '' : 's'}.
            </p>
            {result.errors.length > 0 && (
              <p className="alert">
                {result.errors.length} row{result.errors.length === 1 ? '' : 's'} could not be
                added: {result.errors.map((e) => `row ${e.row + 1} (${e.message})`).join(', ')}.
              </p>
            )}
            <p className="hint">
              These temporary passwords are shown only now. Download them and give each family
              theirs.
            </p>
            <div className="row">
              <button type="button" className="btn" onClick={download}>
                Download the passwords (CSV)
              </button>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Username</th>
                    <th>Password</th>
                    <th>Guardian password</th>
                  </tr>
                </thead>
                <tbody>
                  {result.created.map((c) => (
                    <tr key={c.username}>
                      <td>{c.name}</td>
                      <td>{c.username}</td>
                      <td>
                        <code>{c.tempPassword}</code>
                      </td>
                      <td>
                        {c.guardianTempPassword ? (
                          <code>{c.guardianTempPassword}</code>
                        ) : (
                          'existing account'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
