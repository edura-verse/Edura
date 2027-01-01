'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { FileField } from '../../file-field';
import { InfoHint } from '../../info-hint';
import { failedRowsCsv, type RowProblem, type SentRow } from './failed-rows';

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

type Row = SentRow & { matchKey?: string };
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
/** Whether the ready rows start studying at once, and why (the free trial takes all or none). */
interface Enrolment {
  free: boolean;
  trial: 'running' | 'ended' | 'none';
  placesLeft: number | null;
  limit: number;
}
interface Result {
  valid: number;
  errors: RowProblem[];
  flags: { row: number; message: string }[];
  enrolment?: Enrolment;
  noClass?: number;
  quotes?: { id: string; label: string; status: string; students: number; campus: string }[];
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

function download(name: string, csv: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** What will happen to the ready rows, or what did, in words. */
function outcome(e: Enrolment, n: number): string {
  if (n === 0) return '';
  const all = n === 1 ? 'The student' : `All ${n}`;
  if (e.free) return `${all} can study at once: free during your trial.`;
  if (e.trial === 'running')
    return `${all} will wait for payment: your free trial has ${e.placesLeft} of ${e.limit} places left and this file has ${students(n)} to add.`;
  return `${all} will wait for payment approval, as new students do.`;
}

/** Refused rows grouped by reason, each with its row number, name and the class the file named. */
function Refused({ rows, errors }: { rows: Row[]; errors: RowProblem[] }) {
  const why = new Map<string, number[]>();
  for (const e of errors) {
    if (e.row < 1) continue;
    const m = said(e.message);
    const at = why.get(m) ?? [];
    if (!at.includes(e.row)) why.set(m, [...at, e.row]);
  }
  const who = (n: number) => {
    const r = rows[n - 1];
    const place = [r?.place?.className, r?.place?.section].filter(Boolean).join(' · ');
    return `Row ${n} ${r?.name ?? ''}${place ? ` (${place})` : ''}`;
  };
  return (
    <ul className="import-refused">
      {[...why].map(([reason, at]) => (
        <li key={reason}>
          <b>
            {reason} — {at.length} row{at.length === 1 ? '' : 's'}
          </b>
          <span className="muted">{at.slice(0, 3).map(who).join(' · ')}</span>
          {at.length > 3 && (
            <details>
              <summary>Show all {at.length}</summary>
              <ul>
                {at.map((n) => (
                  <li key={n}>{who(n)}</li>
                ))}
              </ul>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Import, step 1: upload the list. What was read opens on its own page, …/import/review. */
export function StudentImporter({
  trial,
}: {
  /** Free places left while the trial runs; null otherwise. */
  trial?: { left: number | null; limit: number } | null;
}) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function read(picked: File | undefined) {
    setProblem(null);
    if (!picked) return;
    // A dropped file is not held to `accept`, and the server would read anything as text.
    if (!/\.(csv|xlsx|pdf)$/i.test(picked.name)) return setProblem(OWN.UNSUPPORTED_MEDIA_TYPE);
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
      {typeof trial?.left === 'number' && (
        <p role="status" className="notice">
          Free trial: {trial.left} of {trial.limit} student places left. A file with more new
          students than that all waits for payment.
        </p>
      )}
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
          <FileField
            drop="CSV, Excel (.xlsx) or PDF"
            aria-label="CSV, Excel (.xlsx) or PDF file"
            accept=".csv,.xlsx,.pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf"
            busy={busy}
            disabled={busy}
            onChange={(e) => {
              void read(e.target.files?.[0]);
              // So that the same file, once corrected, can be chosen again.
              e.target.value = '';
            }}
          />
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
  // Off: a row whose class Edura does not have is refused. On: it is added with no class.
  const [noClassOk, setNoClassOk] = useState(false);
  // What was sent, kept after adding so refused rows can still be named and downloaded.
  const [sent, setSent] = useState<Row[]>([]);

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
      const { matchKey, place, ...rest } = r;
      const classId = matchKey ? choice[matchKey] : undefined;
      return {
        ...rest,
        // With no class chosen the server is told what the file said, and refuses the row by name.
        ...(classId ? { classId } : place && !noClassOk ? { place } : {}),
        ...(ticked.has(i + 1) ? { confirmDuplicate: true } : {}),
      };
    });
    const { ok, data } = await send('POST', '/student-tools/import/students', { rows, dryRun });
    setBusy(false);
    if (!ok) return setProblem(messageFor(data.code as string | undefined));
    if (dryRun) return setCheck(data as unknown as Result);
    setSent(file.rows);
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
    download('new-student-passwords.csv', csv);
  }

  /** Refused rows, and likely duplicates left unticked, ready to correct and upload again. */
  function downloadFailed(rows: Row[], result: Result) {
    const problems = [
      ...result.errors.map((e) => ({ ...e, message: said(e.message) })),
      ...result.flags.filter((f) => !ticked.has(f.row)),
    ];
    download('students-not-imported.csv', failedRowsCsv(rows, problems));
  }
  const refused = (result: Result) =>
    new Set(result.errors.filter((e) => e.row > 0).map((e) => e.row)).size;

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
            {needClass > 0 && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={noClassOk}
                  onChange={(e) => {
                    setNoClassOk(e.target.checked);
                    setCheck(null);
                  }}
                />
                <span>
                  Also import students whose class is not found, with no class (add them to one
                  later from Academics, Classes)
                </span>
              </label>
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
                  {refused(check) > 0 &&
                    `${refused(check)} of ${file.rows.length} rows cannot be imported. `}
                  {students(check.valid)} can be added.
                </p>
                {check.enrolment && <p>{outcome(check.enrolment, check.valid)}</p>}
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
                  <>
                    {check.errors
                      .filter((e) => e.row < 1)
                      .map((e) => (
                        <p role="alert" className="alert" key={e.message}>
                          {said(e.message)}
                        </p>
                      ))}
                    <p className="hint">
                      Row numbers count the students in your file, not the header line.
                    </p>
                    <Refused rows={file.rows} errors={check.errors} />
                  </>
                )}
                {(check.errors.length > 0 || check.flags.length > 0) && (
                  <div className="row">
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() => downloadFailed(file.rows, check)}
                      {...hintProps('students.import.failed')}
                    >
                      Download the rows that failed (CSV)
                    </button>
                    <Link href="/students/import">Choose another file</Link>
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
            {done.enrolment && !done.enrolment.free && done.enrolment.trial === 'running' && (
              <p>
                Your free trial had {done.enrolment.placesLeft} of {done.enrolment.limit} places
                left and this file added {students(done.created.length)}, so they all wait.
              </p>
            )}
            {done.noClass ? (
              <p>
                {students(done.noClass)} {done.noClass === 1 ? 'has' : 'have'} no class yet: add{' '}
                {done.noClass === 1 ? 'the student' : 'them'} to one from{' '}
                <Link href="/academics/classes">Academics, Classes</Link>.
              </p>
            ) : null}
            {done.quotes?.map((q) => (
              <p key={q.id} className="row">
                <b>
                  Quote {q.label} · {students(q.students)}
                  {done.quotes && done.quotes.length > 1 ? ` · ${q.campus}` : ''} ·{' '}
                  {q.status === 'awaiting_owner'
                    ? 'waiting for the owner to send it to Edura'
                    : 'sent to Edura, waiting for approval'}
                </b>
              </p>
            ))}
            {done.quotes?.length ? (
              <div className="row">
                <Link className="btn" href="/quotes" {...hintProps('students.import.quotes')}>
                  See the quotes
                </Link>
              </div>
            ) : done.created.some((c) => !c.free) ? (
              <p className="alert">
                No quote could be made for them. Open People, Quotes and choose Create quote.
              </p>
            ) : null}
            {done.errors.length > 0 && (
              <>
                <p className="alert">
                  {refused(done) || done.errors.length} row
                  {(refused(done) || done.errors.length) === 1 ? '' : 's'} could not be added.
                </p>
                {done.errors
                  .filter((e) => e.row < 1)
                  .map((e) => (
                    <p role="alert" className="alert" key={e.message}>
                      {said(e.message)}
                    </p>
                  ))}
                <Refused rows={sent} errors={done.errors} />
                <div className="row">
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => downloadFailed(sent, done)}
                    {...hintProps('students.import.failed')}
                  >
                    Download the rows that failed (CSV)
                  </button>
                </div>
              </>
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
