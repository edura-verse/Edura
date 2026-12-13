'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { InfoHint } from '../../info-hint';

type Kind = 'students' | 'staff';
const MAX = 300;
const WORDS = {
  students: {
    one: 'student',
    many: 'students',
    template:
      'name,username,guardian_name,guardian_email,guardian_phone\nAmna Khan,amna.khan,Imran Khan,imran@example.com,0300 1234567\n',
    needs: 'the student’s name and the guardian’s name, email and mobile number',
  },
  staff: {
    one: 'staff member',
    many: 'staff',
    template:
      'name,email,role,designation,department,phone,salary,joining_date\nAyesha Siddiqui,ayesha@example.com,Teacher,Senior Teacher,Science,0300 1234567,45000,2021-08-01\n',
    needs: 'each person’s name and email',
  },
};
const OWN = {
  UNSUPPORTED_MEDIA_TYPE: 'That file could not be read. Upload a PDF or a CSV file.',
  PAYLOAD_TOO_LARGE: 'That file is too big. A file can be up to 5 MB and 300 pages.',
};

/** Where the read rows wait for the review page: this browser tab only, removed once added. */
const stored = (kind: Kind) => `edura-import-${kind}`;
const base = (kind: Kind) => (kind === 'students' ? '/students/import' : '/staff/import');

/** What the server read from the file: the rows, and how it understood each column. */
interface FileRead {
  rows: Record<string, unknown>[];
  columns: { key: string; field: string; header: string }[];
  missing: string[];
  ignored: string[];
  generatedUsernames?: number;
}
interface Check {
  valid: number;
  errors: { row: number; field?: string; message: string }[];
  created: {
    row: number;
    name: string;
    username: string;
    tempPassword: string;
    guardianTempPassword?: string | null;
  }[];
}

/** The value at "guardian.email" in a row; a salary is kept in paisa and shown in rupees. */
function cell(row: Record<string, unknown>, key: string): string {
  const v = key
    .split('.')
    .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], row);
  return key.endsWith('salaryMinor') && typeof v === 'number' ? String(v / 100) : String(v ?? '');
}

/** Import, step 1: upload the list. What was read opens on its own page, …/import/review. */
export function Importer({ kind = 'students' }: { kind?: Kind }) {
  const w = WORDS[kind];
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function read(picked: File | undefined) {
    setProblem(null);
    if (!picked) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/student-tools/import/read?kind=${kind}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: picked,
      });
      const data = (await res.json().catch(() => ({}))) as FileRead & { code?: string };
      if (!res.ok) return setProblem(messageFor(data, OWN));
      const found = data.columns.map((c) => `${c.field} (“${c.header}”)`).join(', ');
      if (data.rows.length === 0)
        return setProblem(
          `No list of ${w.many} was found in this file. It needs ${w.needs}. A scanned page (a photo of paper) has no text to read: upload the original file instead.`,
        );
      if (data.missing.length)
        return setProblem(
          `This file has no column for: ${data.missing.join(', ')}. Add it and upload the file again. Found: ${found}.`,
        );
      if (data.rows.length > MAX)
        return setProblem(
          `A file can hold up to ${MAX} ${w.many} at a time (this one has ${data.rows.length}). Split it and import in parts.`,
        );
      sessionStorage.setItem(stored(kind), JSON.stringify(data));
      router.push(`${base(kind)}/review`);
    } catch {
      setProblem('The file could not be uploaded. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack quiz-form">
      <section className="card">
        <div className="card-body stack-sm">
          <p>
            Upload the list you already have, as a PDF or a CSV file. The columns can be in any
            order and under your own names (for example “Father Name” or “Contact No”): Edura works
            out which is which. It needs {w.needs}.{' '}
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(w.template)}`}
              download={`${kind}-template.csv`}
            >
              Download a template
            </a>
            .
          </p>
          <label>
            PDF or CSV file
            <input
              type="file"
              accept=".pdf,.csv,application/pdf,text/csv"
              disabled={busy}
              onChange={(e) => void read(e.target.files?.[0])}
            />
          </label>
          {busy && <p className="muted">Reading the file…</p>}
          {problem && (
            <p role="alert" className="alert">
              {problem}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

/** Import, step 2: look over what was read, check it, then add everyone. */
export function ImportReview({
  kind = 'students',
  customRoles = [],
}: {
  kind?: Kind;
  customRoles?: { key: string; name: string }[];
}) {
  const w = WORDS[kind];
  // undefined while the tab's storage is read; null when there is nothing to review.
  const [file, setFile] = useState<FileRead | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [roleKey, setRoleKey] = useState('teacher');
  const [salary, setSalary] = useState('');
  const count = (n: number) => `${n} ${n === 1 ? w.one : w.many}`;

  useEffect(() => {
    const raw = sessionStorage.getItem(stored(kind));
    setFile(raw ? (JSON.parse(raw) as FileRead) : null);
  }, [kind]);

  async function run(dryRun: boolean) {
    setBusy(true);
    setProblem(null);
    const body =
      kind === 'students'
        ? { rows: file?.rows, dryRun }
        : {
            rows: file?.rows,
            dryRun,
            defaults: {
              roleKey,
              ...(salary.trim() ? { salaryMinor: Math.round(Number(salary) * 100) } : {}),
            },
          };
    const { ok, data } = await send('POST', `/student-tools/import/${kind}`, body);
    setBusy(false);
    if (!ok) return setProblem(messageFor(data.code as string | undefined));
    setResult(data as unknown as Check);
    if (!dryRun) {
      sessionStorage.removeItem(stored(kind));
      setFile(null);
    }
  }

  const download = () => {
    const guardian = kind === 'students';
    const csv = [
      `name,${guardian ? 'username' : 'email'},temporary_password${guardian ? ',guardian_temporary_password' : ''}`,
      ...(result?.created ?? []).map((c) =>
        [c.name, c.username, c.tempPassword, ...(guardian ? [c.guardianTempPassword ?? ''] : [])]
          .map((v) => `"${v.replace(/"/g, '""')}"`)
          .join(','),
      ),
    ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `new-${kind === 'students' ? 'student' : 'staff'}-passwords.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  // A row that could not be added carries the reason as a code ("PEOPLE_EMAIL_IN_USE").
  const said = (m: string) => (/^[A-Z][A-Z0-9_]+$/.test(m) ? messageFor(m) : m);

  if (file === undefined) return <p className="muted">Loading…</p>;
  if (file === null && !result)
    return (
      <p className="empty-state card">
        Nothing to review. <Link href={base(kind)}>Upload a file</Link> first.
      </p>
    );
  return (
    <div className="stack quiz-form">
      {problem && (
        <p role="alert" className="alert">
          {problem}
        </p>
      )}
      {file && !result && (
        <section className="card">
          <div className="card-body stack-sm">
            <p role="status" className="status ok">
              {count(file.rows.length)} read. Look over the list below before you go on.
            </p>
            <p className="hint">
              Read as:{' '}
              {file.columns.map((c) => `${c.field} from “${c.header}”`).join('; ') || 'nothing'}.
              {file.ignored.length > 0 && ` Not imported: ${file.ignored.join(', ')}.`}
              {file.generatedUsernames
                ? ` The file gave no username for ${count(file.generatedUsernames)}, so one was made from each name.`
                : ''}
            </p>
            {kind === 'staff' && (
              <div className="row">
                <label>
                  Role, when the file does not name one
                  <select value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
                    <option value="teacher">Teacher</option>
                    <option value="administrator">Administrator</option>
                    <option value="principal">Principal</option>
                    <option value="accountant">Accountant</option>
                    <option value="librarian">Librarian</option>
                    <option value="campus_admin">Campus Administrator</option>
                    {customRoles.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Monthly salary (PKR), when the file does not give one
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="e.g. 45000"
                    value={salary}
                    onChange={(e) => setSalary(e.target.value)}
                  />
                </label>
              </div>
            )}
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Row</th>
                    {kind === 'students' && <th>Username</th>}
                    {file.columns
                      .filter((c) => c.key !== 'username')
                      .map((c) => (
                        <th key={c.key}>{c.field}</th>
                      ))}
                  </tr>
                </thead>
                <tbody>
                  {file.rows.map((r, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the rows never reorder
                    <tr key={i}>
                      <td>{i + 1}</td>
                      {kind === 'students' && <td>{cell(r, 'username')}</td>}
                      {file.columns
                        .filter((c) => c.key !== 'username')
                        .map((c) => (
                          <td key={c.key}>{cell(r, c.key)}</td>
                        ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => run(true)}
                {...hintProps('students.import.check')}
              >
                {busy ? 'Checking…' : 'Check the file'}
              </button>
            </div>
          </div>
        </section>
      )}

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
                        <td>{e.row}</td>
                        <td>{e.field ?? ''}</td>
                        <td>{said(e.message)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {file && result.valid > 0 && (
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => run(false)}
                  {...hintProps('students.import.add')}
                >
                  {busy ? 'Adding…' : `Add ${count(result.valid)}`}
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
              Added {count(result.created.length)}.
            </p>
            {result.errors.length > 0 && (
              <p className="alert">
                {result.errors.length} row{result.errors.length === 1 ? '' : 's'} could not be
                added: {result.errors.map((e) => `row ${e.row} (${said(e.message)})`).join(', ')}.
              </p>
            )}
            <p className="hint">
              These temporary passwords are shown only now. Download them and give each{' '}
              {kind === 'students' ? 'family' : 'person'} theirs.
            </p>
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={download}
                {...hintProps('students.import.passwords')}
              >
                Download the passwords (CSV)
              </button>
              <InfoHint id="students.import.passwords" />
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>{kind === 'students' ? 'Username' : 'Email'}</th>
                    <th>Password</th>
                    {kind === 'students' && <th>Guardian password</th>}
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
                      {kind === 'students' && (
                        <td>
                          {c.guardianTempPassword ? (
                            <code>{c.guardianTempPassword}</code>
                          ) : (
                            'existing account'
                          )}
                        </td>
                      )}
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
