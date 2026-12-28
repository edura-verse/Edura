'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { InfoHint } from '../../info-hint';

const MAX = 2000;
// Ten demo students over 2 campuses, sections A and B, 4 classes (spec 2026-12-15 §4.1).
const SAMPLE = `Student name,Class,Section,Campus
Amna Khan,Grade 5,A,Main Campus
Bilal Ahmed,Grade 5,A,Main Campus
Fatima Noor,Grade 5,A,Main Campus
Sara Ali,Grade 5,B,Main Campus
Hamza Tariq,Grade 5,B,Main Campus
Usman Raza,Grade 6,A,City Campus
Zainab Hussain,Grade 6,A,City Campus
Omar Farooq,Grade 6,A,City Campus
Ali Hassan,Grade 6,B,City Campus
Maryam Iqbal,Grade 6,B,City Campus
`;
const HOW: Record<string, string> = {
  exact: 'Exact',
  letter: 'Section read as a letter',
  ai: 'AI guess: please check',
  none: 'Not matched',
};
const OWN = {
  UNSUPPORTED_MEDIA_TYPE: 'That file could not be read. Upload a CSV, Excel (.xlsx) or PDF file.',
  PAYLOAD_TOO_LARGE: 'That file is too big. A file can be up to 5 MB.',
};
/** Where the read rows wait for the review page: this browser tab only, removed once added. */
const STORED = 'edura-import-students';

type Row = Record<string, unknown> & { name: string; username: string; matchKey?: string };
interface Match {
  key: string;
  className: string;
  section: string;
  campus: string;
  classId: string | null;
  how: string;
}
interface Read {
  rows: Row[];
  missing: string[];
  generatedUsernames?: number;
  places: {
    campuses: { id: string; name: string }[];
    classes: { id: string; campusId: string; name: string; section: string }[];
  };
  matches: Match[];
}
interface Result {
  valid: number;
  errors: { row: number; field?: string; message: string }[];
  flags: { row: number; message: string }[];
  created: {
    name: string;
    className: string | null;
    username: string;
    tempPassword: string;
    parentUsername: string | null;
    parentEmail: string | null;
    parentTempPassword: string | null;
    free: boolean;
  }[];
}
const students = (n: number) => `${n} student${n === 1 ? '' : 's'}`;
// A row that could not be added carries the reason as a code ("PEOPLE_EMAIL_IN_USE").
const said = (m: string) => (/^[A-Z][A-Z0-9_]+$/.test(m) ? messageFor(m) : m);

/** Import, step 1: upload the list. What was read opens on its own page, …/import/review. */
export function StudentImporter() {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function read(picked: File | undefined) {
    setProblem(null);
    if (!picked) return;
    setBusy(true);
    try {
      const res = await fetch('/api/student-tools/import/read?kind=students', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: picked,
      });
      const data = (await res.json().catch(() => ({}))) as Read & { code?: string };
      if (!res.ok) return setProblem(messageFor(data, OWN));
      if (!data.rows.length)
        return setProblem(
          'No students were found in this file. Download the sample to see the layout. A scanned page (a photo of paper) has no text to read: upload the original file instead.',
        );
      if (data.missing.length)
        return setProblem(`This file has no column for: ${data.missing.join(', ')}.`);
      if (data.rows.length > MAX)
        return setProblem(
          `A file can hold up to ${MAX} students (this one has ${data.rows.length}). Split it and import in parts.`,
        );
      sessionStorage.setItem(STORED, JSON.stringify(data));
      router.push('/students/import/review');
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
            Upload a CSV or Excel file with one student on each line:{' '}
            <b>student name, class, section, campus</b>. For Excel, the first sheet is read. A
            header row is optional, and capital or small letters do not matter. Up to {MAX} students
            at a time. Each student and a parent get a username and a temporary password; no email
            is needed now, it is confirmed when they first sign in.{' '}
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE)}`}
              download="students-sample.csv"
            >
              Download a sample with 10 students
            </a>
            .
          </p>
          <label>
            CSV, Excel (.xlsx) or PDF file
            <input
              type="file"
              accept=".csv,.xlsx,.pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf"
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

/** Import, step 2: check the classes, check the file, then add everyone together. */
export function StudentImportReview() {
  // undefined while the tab's storage is read; null when there is nothing to review.
  const [file, setFile] = useState<Read | null | undefined>(undefined);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [check, setCheck] = useState<Result | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem(STORED);
    const data = raw ? (JSON.parse(raw) as Read) : null;
    if (data) setChoice(Object.fromEntries(data.matches.map((m) => [m.key, m.classId ?? ''])));
    setFile(data);
  }, []);

  const campusName = useMemo(
    () => new Map(file?.places.campuses.map((c) => [c.id, c.name]) ?? []),
    [file],
  );
  const needClass = file ? file.rows.filter((r) => r.matchKey && !choice[r.matchKey]).length : 0;

  async function run(dryRun: boolean) {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    const rows = file.rows.map((r, i) => {
      const { matchKey, place: _place, ...rest } = r;
      return {
        ...rest,
        ...(matchKey && choice[matchKey] ? { classId: choice[matchKey] } : {}),
        ...(ticked.has(i + 1) ? { confirmDuplicate: true } : {}),
      };
    });
    const { ok, data } = await send('POST', '/student-tools/import/students', { rows, dryRun });
    setBusy(false);
    if (!ok) return setProblem(messageFor(data.code as string | undefined));
    if (dryRun) return setCheck(data as unknown as Result);
    setDone(data as unknown as Result);
    sessionStorage.removeItem(STORED);
    setFile(null);
  }

  function downloadPasswords() {
    const head = [
      'student_name',
      'class',
      'username',
      'temporary_password',
      'parent_username_or_email',
      'parent_temporary_password',
    ];
    const csv = [
      head.join(','),
      ...(done?.created ?? []).map((c) =>
        [
          c.name,
          c.className ?? '',
          c.username,
          c.tempPassword,
          c.parentUsername ?? c.parentEmail ?? '',
          c.parentTempPassword ?? '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(','),
      ),
    ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'new-student-passwords.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (file === undefined) return <p className="muted">Loading…</p>;
  if (file === null && !done)
    return (
      <p className="empty-state card">
        Nothing to review. <Link href="/students/import">Upload a file</Link> first.
      </p>
    );
  return (
    <div className="stack quiz-form">
      {problem && (
        <p role="alert" className="alert">
          {problem}
        </p>
      )}
      {file && (
        <section className="card">
          <div className="card-body stack-sm">
            <p role="status" className={`status ${needClass ? 'warn' : 'ok'}`}>
              {file.rows.length} students read: {file.rows.length - needClass} ready
              {needClass ? `, ${needClass} need a class` : ''}.
            </p>
            {file.generatedUsernames ? (
              <p className="hint">
                The file gave no username for {file.generatedUsernames}, so one was made from each
                name.
              </p>
            ) : null}
            {file.matches.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>The file says</th>
                      <th>Edura class</th>
                      <th>How</th>
                    </tr>
                  </thead>
                  <tbody>
                    {file.matches.map((m) => (
                      <tr key={m.key}>
                        <td>{[m.className, m.section, m.campus].filter(Boolean).join(' · ')}</td>
                        <td>
                          <select
                            aria-label={`Class for ${m.className}`}
                            value={choice[m.key] ?? ''}
                            onChange={(e) => {
                              setChoice({ ...choice, [m.key]: e.target.value });
                              setCheck(null);
                            }}
                          >
                            <option value="">Choose a class…</option>
                            {file.places.classes.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} ({c.section}, {campusName.get(c.campusId) ?? ''})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          {choice[m.key] && choice[m.key] !== (m.classId ?? '') ? (
                            'Chosen by you'
                          ) : m.how === 'ai' || m.how === 'none' ? (
                            <b>{HOW[m.how]}</b>
                          ) : (
                            HOW[m.how]
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void run(true)}
                {...hintProps('students.import.check')}
              >
                {busy && !check ? 'Checking…' : 'Check the file'}
              </button>
            </div>
            {check && (
              <div className="stack-sm">
                <p role="status" className={check.errors.length ? 'status warn' : 'status ok'}>
                  {students(check.valid)} can be added.
                </p>
                {check.flags.map((f) => (
                  <label key={`f${f.row}`} className="check">
                    <input
                      type="checkbox"
                      checked={ticked.has(f.row)}
                      onChange={(e) => {
                        const next = new Set(ticked);
                        if (e.target.checked) next.add(f.row);
                        else next.delete(f.row);
                        setTicked(next);
                      }}
                    />
                    <span>
                      Row {f.row}: {f.message}. Already added? Tick to add this one anyway, then
                      check again.
                    </span>
                  </label>
                ))}
                {check.errors.length > 0 && (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Problem</th>
                        </tr>
                      </thead>
                      <tbody>
                        {check.errors.map((e) => (
                          <tr key={`${e.row}-${e.field}-${e.message}`}>
                            <td>{e.row || ''}</td>
                            <td>{said(e.message)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {check.valid > 0 && (
                  <div className="row">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy}
                      onClick={() => void run(false)}
                      {...hintProps('students.import.add')}
                    >
                      {busy ? 'Adding…' : `Add ${students(check.valid)}`}
                    </button>
                    {(check.errors.length > 0 || check.flags.length > 0) && (
                      <span className="muted">
                        The rows above are skipped. All others are added together.
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {done && (
        <section className="card">
          <div className="card-body stack-sm">
            <p role="status" className="status ok">
              Added {students(done.created.length)}.{' '}
              {done.created.length === 0
                ? ''
                : done.created.every((c) => c.free)
                  ? 'Free during your trial: they can sign in now.'
                  : 'They wait for payment approval, as new students do.'}
            </p>
            {done.errors.length > 0 && (
              <p className="alert">
                {done.errors.length} row{done.errors.length === 1 ? '' : 's'} could not be added:{' '}
                {done.errors
                  .map((e) => (e.row ? `row ${e.row} (${said(e.message)})` : said(e.message)))
                  .join(', ')}
                .
              </p>
            )}
            {done.created.length > 0 && (
              <>
                <p className="hint">
                  The temporary passwords are shown only now. Download the sheet, keep it safe and
                  give each family theirs privately.
                </p>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    onClick={downloadPasswords}
                    {...hintProps('students.import.passwords')}
                  >
                    Download the passwords sheet (CSV)
                  </button>
                  <InfoHint id="students.import.passwords" />
                </div>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
