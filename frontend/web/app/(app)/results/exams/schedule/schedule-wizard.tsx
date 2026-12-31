'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { DateInput } from '../../../../date-input';

/**
 * Schedule exams (Figma T28 to T31, dialogs O16 to O18): pick several classes, let Edura draw up a
 * random date sheet, edit it, then save or announce it. One exam is made per class.
 */

export interface Cls {
  id: string;
  grade: string;
  section: string;
  students: number;
  subjects: { subjectId: string; name: string }[];
}
interface Session {
  id: string;
  name: string;
  terms: { id: string; name: string }[];
}
type Format = 'written' | 'oral' | 'practical' | 'mcq';
type Mode = 'same' | 'rotate';
interface Paper {
  classId: string;
  subjectId: string;
  date: string;
  slot: number;
}
interface Detail {
  startTime: string;
  durationMin: number;
  maxMarks: number;
  passMarks: number;
  format: Format;
  timeEdited: boolean;
  dateEdited: boolean;
}
interface Holiday {
  date: string;
  name: string;
}
interface Generated {
  days: string[];
  papers: Paper[];
  calendarHolidays: { title: string; date: string }[];
  skippedClasses: string[];
}

const FORMATS: Record<Format, string> = {
  written: 'Written',
  oral: 'Oral',
  practical: 'Practical',
  mcq: 'MCQ',
};
const STEPS = [
  ['Classes', 'Pick grades and sections'],
  ['Date sheet', 'Same day, or rotated'],
  ['Review & edit', 'Shuffle, hold, add holidays'],
  ['Times & announce', 'Set times, tell students'],
] as const;

const NOT_MADE =
  'Edura could not make the date sheet. The problem is on our side; your choices are kept. Please try again.';
const DAY = 86_400_000;
const at = (s: string) => new Date(`${s}T00:00:00Z`).getTime();
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const fmt = (s: string, o: Intl.DateTimeFormatOptions) =>
  new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
const isWeekend = (s: string) => [0, 6].includes(new Date(`${s}T00:00:00Z`).getUTCDay());
const addMinutes = (hhmm: string, m: number) => {
  const [h, mm] = hhmm.split(':').map(Number) as [number, number];
  const t = (h * 60 + mm + m) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const nextMonday = () => {
  const t = Date.now();
  const d = new Date(t);
  return iso(t + ((8 - d.getUTCDay()) % 7 || 7) * DAY);
};
/** The subject colour is picked from its name, so a subject looks the same on every page. */
const TONES = ['pen', 'board', 'hl', 'ochre', 'violet', 'red', 'blue'];
export const toneOf = (name: string) =>
  TONES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length];

const keyOf = (p: { classId: string; subjectId: string }) => `${p.classId}|${p.subjectId}`;
const label = (c: Cls) => `${c.grade} · ${c.section}`;

function Radio({ on }: { on: boolean }) {
  return <span className={on ? 'sx-radio on' : 'sx-radio'} aria-hidden />;
}
function Tick({ on }: { on: boolean }) {
  return (
    <span className={on ? 'sx-tick on' : 'sx-tick'} aria-hidden>
      {on ? '✓' : ''}
    </span>
  );
}

export function ScheduleWizard({ classes, sessions }: { classes: Cls[]; sessions: Session[] }) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  // step 1
  const [name, setName] = useState('');
  const [type, setType] = useState('midterm');
  const [sid, setSid] = useState(sessions[0]?.id ?? '');
  const [termId, setTermId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // step 2
  const [startDate, setStartDate] = useState(nextMonday());
  const [perDay, setPerDay] = useState(1);
  const [skipWeekends, setSkipWeekends] = useState(true);
  const [skipCalendar, setSkipCalendar] = useState(true);
  const [method, setMethod] = useState<'random' | 'manual'>('random');
  const [modes, setModes] = useState<Record<string, Mode>>({});
  // step 3
  const [sheet, setSheet] = useState<Generated | null>(null);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [details, setDetails] = useState<Record<string, Detail>>({});
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [seed, setSeed] = useState(1);
  const [edit, setEdit] = useState<Paper | null>(null);
  const [holidayDialog, setHolidayDialog] = useState<string | null>(null);
  // step 4
  const [startTime, setStartTime] = useState('09:00');
  const [duration, setDuration] = useState(120);
  const [tab, setTab] = useState('');
  // how the date sheet is looked at in step 3
  const [view, setView] = useState<'all' | 'one'>('all');
  const [gradeSel, setGradeSel] = useState('');
  const [wide, setWide] = useState(false);
  const [oneId, setOneId] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [who, setWho] = useState({ students: true, guardians: true, teachers: true, sms: false });
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const terms = sessions.find((s) => s.id === sid)?.terms ?? [];
  const grades = useMemo(() => {
    const m = new Map<string, Cls[]>();
    for (const c of classes) m.set(c.grade, [...(m.get(c.grade) ?? []), c]);
    return [...m.entries()];
  }, [classes]);
  const usable = (c: Cls) => c.subjects.length > 0;
  const chosen = classes.filter((c) => picked.has(c.id) && usable(c));
  const chosenGrades = useMemo(() => {
    const m = new Map<string, Cls[]>();
    for (const c of chosen) m.set(c.grade, [...(m.get(c.grade) ?? []), c]);
    return [...m.entries()];
  }, [chosen]);
  const subjectName = (id: string) =>
    classes.flatMap((c) => c.subjects).find((s) => s.subjectId === id)?.name ?? '';
  const students = chosen.reduce((n, c) => n + c.students, 0);
  const paperCount = chosen.reduce((n, c) => n + c.subjects.length, 0);

  function toggle(ids: string[], on: boolean) {
    setPicked((p) => {
      const n = new Set(p);
      for (const id of ids) on ? n.add(id) : n.delete(id);
      return n;
    });
  }

  // ---- the details of one paper, with the defaults of step 4 ----
  const detailOf = (p: Paper): Detail =>
    details[keyOf(p)] ?? {
      startTime: addMinutes(startTime, p.slot * (duration + 30)),
      durationMin: duration,
      maxMarks: 100,
      passMarks: 40,
      format: 'written',
      timeEdited: false,
      dateEdited: false,
    };
  const patch = (p: Paper, d: Partial<Detail>) =>
    setDetails((all) => ({ ...all, [keyOf(p)]: { ...detailOf(p), ...d } }));

  async function generate(next: {
    seed: number;
    holidays: Holiday[];
    keepEdits?: boolean;
    random?: boolean;
  }) {
    setBusy(true);
    setMsg(null);
    const r = await send('POST', '/results/schedule/generate', {
      classIds: chosen.map((c) => c.id),
      startDate,
      skipWeekends,
      skipCalendarHolidays: skipCalendar,
      holidays: next.holidays,
      papersPerDay: perDay,
      modes: Object.fromEntries(chosenGrades.map(([g]) => [g, modes[g] ?? 'same'])),
      seed: next.seed,
      random: next.random ?? method === 'random',
    });
    setBusy(false);
    if (!r.ok) {
      // A fault of ours is named as such; '' is a reply with no code, e.g. from a proxy.
      setMsg(messageFor(r.data.code, { INTERNAL_ERROR: NOT_MADE, '': NOT_MADE }));
      return false;
    }
    const g = r.data as unknown as Generated;
    setSheet(g);
    setSeed(next.seed);
    setHolidays(next.holidays);
    setPapers(
      g.papers.map((p) => {
        const mine = next.keepEdits ? details[keyOf(p)] : undefined;
        return mine?.dateEdited
          ? { ...p, date: papers.find((o) => keyOf(o) === keyOf(p))?.date ?? p.date }
          : p;
      }),
    );
    if (!next.keepEdits) setDetails({});
    return true;
  }

  async function toSheet() {
    const s = Math.floor(Math.random() * 1_000_000_000);
    if (await generate({ seed: s, holidays: [] })) {
      setTab(chosen[0]?.id ?? '');
      setStep(3);
    }
  }

  // ---- holidays ----
  const examDay = (after: string) => {
    const set = new Set([
      ...holidays.map((h) => h.date),
      ...(sheet?.calendarHolidays.map((c) => c.date) ?? []),
    ]);
    let t = at(after) + DAY;
    for (let i = 0; i < 400; i++, t += DAY) {
      const d = iso(t);
      if ((skipWeekends && isWeekend(d)) || set.has(d)) continue;
      return d;
    }
    return after;
  };
  async function addHoliday(h: Holiday, shift: boolean) {
    const all = [...holidays, h];
    setHolidayDialog(null);
    if (shift) {
      await generate({ seed, holidays: all, keepEdits: true });
      return;
    }
    // keep every other date: only the papers on that day move, to the day after the last one
    const last = [...papers.map((p) => p.date)].sort().pop() ?? h.date;
    let end = last;
    const moved = papers.map((p) => {
      if (p.date !== h.date) return p;
      end = examDay(end);
      return { ...p, date: end };
    });
    setHolidays(all);
    setPapers(moved);
  }

  const days = useMemo(() => {
    const all = new Set([...papers.map((p) => p.date), ...holidays.map((h) => h.date)]);
    return [...all].sort();
  }, [papers, holidays]);
  const cols = chosen.filter((c) => papers.some((p) => p.classId === c.id));
  const colGrades = [...new Set(cols.map((c) => c.grade))];
  const shown = gradeSel ? cols.filter((c) => c.grade === gradeSel) : cols;
  const one = cols.find((c) => c.id === oneId) ?? cols[0];

  /** The date sheet as a PDF, one page for each class asked for: every class has its own sheet. */
  async function downloadPdf(ids: string[]) {
    setPdfBusy(true);
    setMsg(null);
    const classesOut = ids.flatMap((id) => {
      const c = cols.find((x) => x.id === id);
      if (!c) return [];
      const mine = papers.filter((p) => p.classId === id);
      const first = mine.map((p) => p.date).sort()[0] ?? '';
      const last =
        mine
          .map((p) => p.date)
          .sort()
          .pop() ?? '';
      const rows = [
        ...mine.map((p) => {
          const d = detailOf(p);
          return {
            date: p.date,
            subject: subjectName(p.subjectId),
            startTime: d.startTime,
            endTime: addMinutes(d.startTime, d.durationMin),
            format: d.format,
          };
        }),
        ...holidays
          .filter((h) => h.date > first && h.date < last)
          .map((h) => ({ date: h.date, holiday: h.name })),
      ].sort((a, b) => a.date.localeCompare(b.date));
      return [{ name: `${c.grade} · ${c.section}`, rows }];
    });
    try {
      const res = await fetch('/api/results/schedule/pdf', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ exam: name.trim() || 'Exam', classes: classesOut }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { code?: string };
        setMsg(messageFor(data));
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download =
        /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
        'date-sheet.pdf';
      document.body.append(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setMsg('The PDF could not be made. Check your connection and try again.');
    } finally {
      setPdfBusy(false);
    }
  }

  // ---- the checks of step 3 ----
  const checks = useMemo(() => {
    const out: { ok: boolean; text: string }[] = [];
    const clash = cols.some((c) => {
      const per = new Map<string, number>();
      for (const p of papers.filter((x) => x.classId === c.id))
        per.set(p.date, (per.get(p.date) ?? 0) + 1);
      return [...per.values()].some((n) => n > perDay);
    });
    out.push({
      ok: !clash,
      text: clash
        ? `A class has more than ${perDay} paper(s) on one day`
        : 'No class has two papers on one day',
    });
    out.push({
      ok: cols.every((c) => papers.filter((p) => p.classId === c.id).length === c.subjects.length),
      text: 'Every class sits every one of its subjects once',
    });
    const wk = skipWeekends && papers.some((p) => isWeekend(p.date));
    out.push({ ok: !wk, text: wk ? 'A paper falls on a weekend' : 'Nothing falls on a weekend' });
    const lengths = new Set(
      chosenGrades.map(([, cs]) => Math.max(...cs.map((c) => c.subjects.length))),
    );
    if (lengths.size > 1)
      out.push({
        ok: false,
        text: 'Grades have different numbers of papers, so some end later than others',
      });
    return out;
  }, [cols, papers, perDay, skipWeekends, chosenGrades]);

  // ---- save / announce ----
  async function submit(announce: boolean) {
    setBusy(true);
    setMsg(null);
    const body = {
      name: name.trim(),
      type,
      sessionId: sid,
      ...(termId ? { termId } : {}),
      holidays,
      classes: cols.map((c) => ({
        classId: c.id,
        papers: papers
          .filter((p) => p.classId === c.id)
          .map((p) => {
            const d = detailOf(p);
            return {
              subjectId: p.subjectId,
              maxMarks: d.maxMarks,
              passMarks: d.passMarks,
              examDate: p.date,
              startTime: d.startTime,
              durationMin: d.durationMin,
              format: d.format,
            };
          }),
      })),
      announce: announce ? who : null,
    };
    const r = await send('POST', '/results/exams/batch', body);
    setBusy(false);
    setConfirm(false);
    if (!r.ok)
      return setMsg(
        messageFor(r.data.code, {
          RESOURCE_CONFLICT:
            'One of these classes already has an exam with that name this year. Use another name.',
        }),
      );
    const told = (r.data as { told?: number | null }).told;
    router.push(`/results/exams?scheduled=${cols.length}${announce ? `&told=${told ?? 0}` : ''}`);
  }

  const canNext1 = name.trim().length > 0 && sid && chosen.length > 0;
  const lastDay = days[days.length - 1];

  return (
    <div className="stack">
      <Link className="back-link" href="/results/exams">
        ← Back to Results
      </Link>
      <ol className="store-steps sx-steps" aria-label="Steps">
        {STEPS.map(([t, n], i) => {
          const body = (
            <>
              <span className="mono-label">
                STEP {i + 1}
                {i + 1 < step ? '  ·  DONE' : ''}
              </span>
              <strong>{t}</strong>
              <small>{n}</small>
            </>
          );
          return (
            <li key={t} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''}>
              {i + 1 < step ? (
                // A finished step opens again with what you entered kept.
                <button
                  type="button"
                  className="step-back"
                  onClick={() => setStep((i + 1) as 1 | 2 | 3 | 4)}
                  aria-label={`Back to step ${i + 1}: ${t}`}
                >
                  {body}
                </button>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ol>

      {step === 1 && (
        <div className="sx-body">
          <section className="sx-card form">
            <p className="sx-label ink">THE EXAM</p>
            <div className="sx-row">
              <label>
                Exam name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={100}
                  placeholder="e.g. Midterm 2026"
                />
              </label>
              <label>
                Type
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  {['monthly', 'midterm', 'final', 'annual', 'custom'].map((t) => (
                    <option key={t} value={t}>
                      {t[0]?.toUpperCase()}
                      {t.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="sx-row">
              <label>
                Session
                <select
                  value={sid}
                  onChange={(e) => {
                    setSid(e.target.value);
                    setTermId('');
                  }}
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Term <span className="hint">(optional)</span>
                <select value={termId} onChange={(e) => setTermId(e.target.value)}>
                  <option value="">—</option>
                  {terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <hr className="sx-rule" />
            <div className="sx-pick-head">
              <p className="sx-label ink">WHICH CLASSES SIT THIS EXAM?</p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={classes.filter(usable).every((c) => picked.has(c.id)) && picked.size > 0}
                  onChange={(e) =>
                    toggle(
                      classes.filter(usable).map((c) => c.id),
                      e.target.checked,
                    )
                  }
                />
                <span>Select all classes</span>
              </label>
            </div>
            {classes.length === 0 && <p className="notice">Create classes first.</p>}
            {grades.map(([g, secs]) => {
              const ok = secs.filter(usable);
              const n = ok.filter((c) => picked.has(c.id)).length;
              return (
                <div className="sx-grade" key={g}>
                  <div className="sx-grade-name">
                    <h3>{g}</h3>
                    <button
                      type="button"
                      className="sx-all"
                      onClick={() =>
                        toggle(
                          ok.map((c) => c.id),
                          n !== ok.length,
                        )
                      }
                      disabled={ok.length === 0}
                    >
                      <Tick on={ok.length > 0 && n === ok.length} />
                      <span className="sx-label">
                        {n === 0
                          ? 'NO SECTION'
                          : n === ok.length
                            ? 'ALL SECTIONS'
                            : 'SOME SECTIONS'}
                      </span>
                    </button>
                  </div>
                  <div className="sx-secs">
                    {secs.map((c) => (
                      <button
                        type="button"
                        key={c.id}
                        className={`sx-sec${picked.has(c.id) && usable(c) ? ' on' : ''}${usable(c) ? '' : ' off'}`}
                        disabled={!usable(c)}
                        aria-pressed={picked.has(c.id)}
                        onClick={() => toggle([c.id], !picked.has(c.id))}
                      >
                        <span className="sx-sec-t">
                          <Tick on={picked.has(c.id) && usable(c)} />
                          Section {c.section}
                        </span>
                        <span className={usable(c) ? 'sx-label' : 'sx-label red'}>
                          {usable(c) ? `${c.students} STUDENTS` : 'NO SUBJECTS YET'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            {classes.some((c) => !usable(c)) && (
              <p className="notice warn">
                {classes
                  .filter((c) => !usable(c))
                  .map(label)
                  .join(', ')}{' '}
                has no subjects yet, so it cannot be scheduled. Assign its subjects on the class
                page first.
              </p>
            )}
            <div className="row">
              <button className="btn" type="button" disabled={!canNext1} onClick={() => setStep(2)}>
                Next: date sheet →
              </button>
              <Link className="btn ghost" href="/results/exams">
                Cancel
              </Link>
            </div>
          </section>
          <aside className="sx-slip">
            <p className="sx-label red">YOU HAVE PICKED</p>
            <p className="sx-big">
              <b>{chosen.length}</b> classes
            </p>
            <p className="sx-list">
              {chosenGrades.map(([g, cs]) => (
                <span key={g}>
                  {g} · {cs.map((c) => c.section).join(' ')}
                </span>
              ))}
            </p>
            <dl className="sx-facts">
              <div>
                <dt>Students who will be told</dt>
                <dd>{students}</dd>
              </div>
              <div>
                <dt>Different subjects</dt>
                <dd>{new Set(chosen.flatMap((c) => c.subjects.map((s) => s.subjectId))).size}</dd>
              </div>
              <div>
                <dt>Papers to schedule</dt>
                <dd>{paperCount}</dd>
              </div>
            </dl>
            <div className="sx-hl">
              <p className="sx-label ink">WHEN YOU ANNOUNCE</p>
              <p>
                Every student gets a notification in their portal: “Your exam dates have been
                announced.”
              </p>
            </div>
            <p className="note-pen">you can still drop a class on the next pages</p>
          </aside>
        </div>
      )}

      {step === 2 && (
        <div className="sx-body">
          <section className="sx-card form">
            <p className="sx-label ink">WHEN DO THE EXAMS RUN?</p>
            <div className="sx-row">
              <label>
                First paper on
                <DateInput value={startDate} onChange={setStartDate} required />
              </label>
              <label>
                Papers a day (each class)
                <select value={perDay} onChange={(e) => setPerDay(Number(e.target.value))}>
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n} paper{n > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="sx-switches">
              <label className="check">
                <input
                  className="switch"
                  type="checkbox"
                  checked={skipWeekends}
                  onChange={(e) => setSkipWeekends(e.target.checked)}
                />
                <span>Skip Saturdays and Sundays</span>
              </label>
              <label className="check">
                <input
                  className="switch"
                  type="checkbox"
                  checked={skipCalendar}
                  onChange={(e) => setSkipCalendar(e.target.checked)}
                />
                <span>Skip school holidays on the calendar</span>
              </label>
            </div>
            <hr className="sx-rule" />
            <p className="sx-label ink">HOW SHOULD THE DATE SHEET BE MADE?</p>
            <div className="sx-pair">
              {(
                [
                  [
                    'random',
                    'Random date sheet',
                    'Edura reads the subjects each class studies and shuffles them into a fair order.',
                    'RECOMMENDED',
                  ],
                  [
                    'manual',
                    'I will enter the dates',
                    'Start from a blank sheet and type a date against every paper yourself.',
                    '',
                  ],
                ] as const
              ).map(([k, t, d, tag]) => (
                <button
                  type="button"
                  key={k}
                  className={`sx-opt${method === k ? ' on' : ''}`}
                  onClick={() => setMethod(k)}
                  aria-pressed={method === k}
                >
                  <span className="sx-opt-t">
                    <Radio on={method === k} />
                    {t}
                  </span>
                  <span className="sx-opt-d">{d}</span>
                  {tag && <span className="sx-tag">{tag}</span>}
                </button>
              ))}
            </div>
            {chosenGrades.some(([, cs]) => cs.length > 1) && (
              <>
                <hr className="sx-rule" />
                <p className="sx-label ink">SECTIONS OF THE SAME GRADE</p>
                <p className="sx-help">
                  When a grade has more than one section, choose whether its sections sit the same
                  paper on the same day, or different papers on the same day.
                </p>
              </>
            )}
            {chosenGrades
              .filter(([, cs]) => cs.length > 1)
              .map(([g, cs]) => {
                const mode = modes[g] ?? 'same';
                const subs = [
                  ...new Map(
                    cs.flatMap((c) => c.subjects).map((s) => [s.subjectId, s.name]),
                  ).values(),
                ];
                const preview = (m: Mode) => (
                  <div
                    className="sx-mini"
                    aria-hidden
                    style={{ '--n': cs.length } as React.CSSProperties}
                  >
                    <span />
                    {cs.map((c) => (
                      <span key={c.id} className="sx-label">
                        SEC {c.section}
                      </span>
                    ))}
                    {[0, 1].flatMap((d) => [
                      <span key={`d${d}`} className="sx-label">
                        {d ? 'TUE' : 'MON'}
                      </span>,
                      ...cs.map((c, i) => {
                        const s = subs[(m === 'same' ? d : d + i) % subs.length] ?? '';
                        return (
                          <span key={`${d}${c.id}`} className={`sx-chip tone-${toneOf(s)}`}>
                            {s}
                          </span>
                        );
                      }),
                    ])}
                  </div>
                );
                return (
                  <div className="sx-gradepick" key={g}>
                    <p className="sx-gradepick-h">
                      <b>{g}</b>
                      <span className="sx-label">
                        {cs.length} SECTIONS · {cs.map((c) => c.section).join('  ')}
                      </span>
                    </p>
                    <div className="sx-pair">
                      {(
                        [
                          [
                            'same',
                            'Same paper, same day',
                            `Every section of ${g} sits the same subject on the same day.`,
                          ],
                          [
                            'rotate',
                            'Different papers, same day',
                            'On any day each section sits a different subject. Over the exam every section sits every subject.',
                          ],
                        ] as const
                      ).map(([m, t, d]) => (
                        <button
                          type="button"
                          key={m}
                          className={`sx-opt${mode === m ? ' on' : ''}`}
                          onClick={() => setModes((o) => ({ ...o, [g]: m }))}
                          aria-pressed={mode === m}
                        >
                          <span className="sx-opt-t">
                            <Radio on={mode === m} />
                            {t}
                          </span>
                          <span className="sx-opt-d">{d}</span>
                          {preview(m)}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            {chosenGrades.some(([, cs]) => cs.length === 1) && (
              <p className="notice">
                {chosenGrades
                  .filter(([, cs]) => cs.length === 1)
                  .map(([g]) => g)
                  .join(', ')}{' '}
                has one section, so its papers are only shuffled into a random order.
              </p>
            )}
            {msg && (
              <p role="alert" className="alert">
                {msg}
              </p>
            )}
            <div className="row">
              <button className="btn" type="button" disabled={busy || !startDate} onClick={toSheet}>
                {busy ? 'Making the date sheet…' : 'Generate date sheet →'}
              </button>
              <button className="btn ghost" type="button" onClick={() => setStep(1)}>
                Back
              </button>
              <span className="note-pen">next page: edit anything you like</span>
            </div>
          </section>
          <aside className="sx-slip">
            <p className="sx-label red">EDURA WILL USE</p>
            <p className="sx-big serif">
              {Math.max(...chosen.map((c) => c.subjects.length), 0) &&
                Math.ceil(Math.max(...chosen.map((c) => c.subjects.length)) / perDay)}{' '}
              school days
            </p>
            <p className="sx-sub">
              from{' '}
              {fmt(startDate, {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
              , at least
            </p>
            <dl className="sx-facts">
              {chosenGrades.map(([g, cs]) => (
                <div key={g}>
                  <dt>
                    {g} ({cs.length} section{cs.length > 1 ? 's' : ''})
                  </dt>
                  <dd>
                    {Math.max(...cs.map((c) => c.subjects.length))} papers
                    {cs.length > 1 ? ' each' : ''}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="sx-label ink">SUBJECTS READ FROM EACH CLASS</p>
            <p className="sx-chips">
              {[...new Set(chosen.flatMap((c) => c.subjects.map((s) => s.name)))].map((s) => (
                <span key={s} className={`sx-chip tone-${toneOf(s)}`}>
                  {s}
                </span>
              ))}
            </p>
            <p className="note-pen">
              Week-ends are left out. Add holidays or gap days on the next page.
            </p>
          </aside>
        </div>
      )}

      {step === 3 && sheet && (
        <div className={wide ? 'sx-body wide' : 'sx-body'}>
          <div className="stack">
            <div className="sx-toolbar">
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() =>
                  generate({ seed: Math.floor(Math.random() * 1_000_000_000), holidays })
                }
              >
                Shuffle again
              </button>
              <button type="button" className="btn secondary" onClick={() => setHolidayDialog('')}>
                Add a holiday
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setHolidayDialog('Gap day')}
              >
                Add a gap day
              </button>
              <span className="sx-label">
                {method === 'random' ? `RANDOM ORDER  #${(seed % 97) + 1}` : 'ORDERED BY SUBJECT'}
              </span>
            </div>
            {msg && (
              <p role="alert" className="alert">
                {msg}
              </p>
            )}
            <div className="sx-views">
              {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add its own border and spacing to this toolbar */}
              <div className="sx-seg" role="group" aria-label="How to look at the date sheet">
                <button
                  type="button"
                  className={view === 'all' ? 'on' : ''}
                  aria-pressed={view === 'all'}
                  onClick={() => setView('all')}
                >
                  All classes
                </button>
                <button
                  type="button"
                  className={view === 'one' ? 'on' : ''}
                  aria-pressed={view === 'one'}
                  onClick={() => setView('one')}
                >
                  One class at a time
                </button>
              </div>
              {view === 'all' && (
                <button
                  type="button"
                  className="btn ghost small"
                  aria-pressed={wide}
                  onClick={() => setWide((w) => !w)}
                >
                  {wide ? 'Show the side panel' : 'Use the full width'}
                </button>
              )}
              <button
                type="button"
                className="btn secondary small sx-dl"
                disabled={pdfBusy || cols.length === 0}
                onClick={() =>
                  downloadPdf(view === 'one' && one ? [one.id] : shown.map((c) => c.id))
                }
              >
                {pdfBusy
                  ? 'Making the PDF…'
                  : view === 'one' && one
                    ? `Download PDF: ${label(one)}`
                    : gradeSel
                      ? `Download PDF: ${gradeSel} (${shown.length} classes)`
                      : `Download PDF: all ${cols.length} classes`}
              </button>
            </div>
            {view === 'all' && colGrades.length > 1 && (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset would add its own border and spacing to this toolbar
              <div className="sx-gradepick" role="group" aria-label="Show one grade">
                <span className="sx-label">SHOW</span>
                <button
                  type="button"
                  className={gradeSel === '' ? 'sx-chip on' : 'sx-chip'}
                  aria-pressed={gradeSel === ''}
                  onClick={() => setGradeSel('')}
                >
                  All grades ({cols.length})
                </button>
                {colGrades.map((g) => (
                  <button
                    type="button"
                    key={g}
                    className={gradeSel === g ? 'sx-chip on' : 'sx-chip'}
                    aria-pressed={gradeSel === g}
                    onClick={() => setGradeSel(g)}
                  >
                    {g} ({cols.filter((c) => c.grade === g).length})
                  </button>
                ))}
              </div>
            )}
            {view === 'one' && one && (
              <div className="sx-onepick">
                {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add its own border and spacing to this toolbar */}
                <div className="sx-gradepick" role="group" aria-label="Pick a class">
                  {cols.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      className={c.id === one.id ? 'sx-chip on' : 'sx-chip'}
                      aria-pressed={c.id === one.id}
                      onClick={() => setOneId(c.id)}
                    >
                      {label(c)}
                    </button>
                  ))}
                </div>
                <table className="sx-one" aria-label={`Date sheet of ${label(one)}`}>
                  <thead>
                    <tr>
                      <th scope="col" className="sx-label">
                        DATE
                      </th>
                      <th scope="col" className="sx-label">
                        SUBJECT
                      </th>
                      <th scope="col" className="sx-label">
                        TIME
                      </th>
                      <th scope="col" className="sx-label">
                        PAPER
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((d) => {
                      const hol = holidays.find((h) => h.date === d);
                      if (hol)
                        return (
                          <tr className="sx-hol" key={d}>
                            <td colSpan={4}>
                              <span className="sx-label ochre">
                                {fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })}
                              </span>
                              <b>Holiday: {hol.name}</b>
                            </td>
                          </tr>
                        );
                      const p = papers.find((x) => x.classId === one.id && x.date === d);
                      if (!p) return null;
                      const det = detailOf(p);
                      const sn = subjectName(p.subjectId);
                      return (
                        <tr key={d}>
                          <th scope="row" className="sx-date">
                            <span className="sx-label">
                              {fmt(d, { weekday: 'short' }).toUpperCase()}
                            </span>
                            <b>{fmt(d, { day: 'numeric', month: 'short' })}</b>
                          </th>
                          <td>
                            <button
                              type="button"
                              className={`sx-paper tone-${toneOf(sn)}${det.timeEdited || det.dateEdited ? ' edited' : ''}`}
                              onClick={() => setEdit(p)}
                              aria-label={`Edit ${sn}, ${label(one)}`}
                            >
                              {sn}
                            </button>
                          </td>
                          <td className={det.timeEdited ? 'sx-time red' : 'sx-time'}>
                            {det.startTime}–{addMinutes(det.startTime, det.durationMin)}
                          </td>
                          <td>{FORMATS[det.format]}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {/* Many classes: each column keeps a readable width and the sheet scrolls sideways. */}
            {view === 'all' && (
              <div className="sx-scroll">
                <table
                  className="sx-grid"
                  aria-label="Date sheet"
                  style={{ '--cols': shown.length } as React.CSSProperties}
                >
                  <thead>
                    <tr>
                      <th scope="col" className="sx-label">
                        DATE
                      </th>
                      {shown.map((c, i) => (
                        <th
                          key={c.id}
                          scope="col"
                          className={`sx-label ink${i === 0 || shown[i - 1]?.grade !== c.grade ? ' first' : ''}`}
                        >
                          {c.grade.toUpperCase()} · {c.section}
                          <button
                            type="button"
                            className="sx-dlcol"
                            disabled={pdfBusy}
                            title={`Download the date sheet of ${label(c)} as a PDF`}
                            aria-label={`Download the date sheet of ${label(c)} as a PDF`}
                            onClick={() => downloadPdf([c.id])}
                          >
                            PDF ↓
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((d) => {
                      const hol = holidays.find((h) => h.date === d);
                      if (hol)
                        return (
                          <tr className="sx-hol" key={d}>
                            <td colSpan={shown.length + 1}>
                              <span className="sx-label ochre">
                                {fmt(d, {
                                  weekday: 'short',
                                  day: 'numeric',
                                  month: 'short',
                                }).toUpperCase()}
                              </span>
                              <b>Holiday: {hol.name}</b>
                              <span className="sx-label ochre">NO PAPERS</span>
                            </td>
                          </tr>
                        );
                      return (
                        <tr className="sx-day" key={d}>
                          <th scope="row" className="sx-date">
                            <span className="sx-label">
                              {fmt(d, { weekday: 'short' }).toUpperCase()}
                            </span>
                            <b>{fmt(d, { day: 'numeric', month: 'short' })}</b>
                          </th>
                          {shown.map((c, i) => {
                            const p = papers.find((x) => x.classId === c.id && x.date === d);
                            const first = i === 0 || shown[i - 1]?.grade !== c.grade;
                            if (!p)
                              return (
                                <td key={c.id} className={`sx-cell empty${first ? ' first' : ''}`}>
                                  —
                                </td>
                              );
                            const det = detailOf(p);
                            const s = subjectName(p.subjectId);
                            return (
                              <td key={c.id} className={`sx-cell${first ? ' first' : ''}`}>
                                <button
                                  type="button"
                                  className={`sx-paper tone-${toneOf(s)}${det.timeEdited || det.dateEdited ? ' edited' : ''}`}
                                  onClick={() => setEdit(p)}
                                  aria-label={`Edit ${s}, ${label(c)}`}
                                >
                                  {s}
                                </button>
                                <span className={det.timeEdited ? 'sx-time red' : 'sx-time'}>
                                  {det.startTime}–{addMinutes(det.startTime, det.durationMin)}
                                </span>
                                {(det.timeEdited || det.dateEdited) && (
                                  <span className="sx-label red">EDITED</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="note-pen">
              tap a paper to change its date, time or format, or to swap it with another paper of
              the class · scroll sideways to see every class
            </p>
            <p className="sx-legend">
              <span className="sx-label">SUBJECTS</span>
              {[...new Set(papers.map((p) => subjectName(p.subjectId)))].map((s) => (
                <span key={s} className={`sx-chip tone-${toneOf(s)}`}>
                  {s}
                </span>
              ))}
            </p>
          </div>
          <aside className="sx-slip">
            <p className="sx-label red">HOLIDAYS AND GAPS</p>
            {holidays.length === 0 && sheet.calendarHolidays.length === 0 && (
              <p className="sx-sub">None yet.</p>
            )}
            {holidays.map((h) => (
              <div className="sx-holrow" key={h.date}>
                <span>
                  <b>{fmt(h.date, { weekday: 'short', day: 'numeric', month: 'short' })}</b>
                  <small>{h.name}</small>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${h.name}`}
                  onClick={() =>
                    generate({
                      seed,
                      holidays: holidays.filter((x) => x.date !== h.date),
                      keepEdits: true,
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
            {sheet.calendarHolidays.map((h) => (
              <div className="sx-holrow cal" key={h.date}>
                <span>
                  <b>{fmt(h.date, { weekday: 'short', day: 'numeric', month: 'short' })}</b>
                  <small>{h.title} · school calendar</small>
                </span>
              </div>
            ))}
            <p className="sx-sub">Papers after a holiday move down a day, in every class.</p>
            <hr className="sx-rule" />
            <p className="sx-label ink">CHECKS</p>
            <ul className="sx-checks">
              {checks.map((c) => (
                <li key={c.text} className={c.ok ? 'ok' : 'warn'}>
                  <span aria-hidden>{c.ok ? '✓' : '!'}</span>
                  {c.text}
                </li>
              ))}
            </ul>
            <hr className="sx-rule" />
            <p className="sx-sum">
              <b>{days.filter((d) => !holidays.some((h) => h.date === d)).length}</b>
              <span>
                days
                {days[0] && lastDay
                  ? `, ${fmt(days[0], { day: 'numeric', month: 'short' })} to ${fmt(lastDay, { day: 'numeric', month: 'short' })}`
                  : ''}
                , {papers.length} papers
              </span>
            </p>
            <button className="btn" type="button" onClick={() => setStep(4)}>
              Next: times &amp; announce →
            </button>
            <div className="row">
              <button className="btn ghost" type="button" onClick={() => setStep(2)}>
                Back
              </button>
              <button
                type="button"
                className="sx-linkbtn"
                disabled={busy}
                onClick={() => submit(false)}
              >
                Save as draft
              </button>
            </div>
          </aside>
        </div>
      )}

      {step === 4 && (
        <div className="sx-body">
          <section className="sx-card form">
            <p className="sx-label ink">PAPER TIMES</p>
            <div className="sx-row">
              <label>
                Every paper starts at
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </label>
              <label>
                Paper length
                <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                  {[30, 45, 60, 90, 120, 150, 180].map((m) => (
                    <option key={m} value={m}>
                      {m >= 60
                        ? `${Math.floor(m / 60)} hour${m >= 120 ? 's' : ''}${m % 60 ? ` ${m % 60} min` : ''}`
                        : `${m} minutes`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="sx-help">
              You can change the time of any single paper below. Edited times are marked in red.
            </p>
            <hr className="sx-rule" />
            <p className="sx-label ink">MARKS AND FORMAT, CLASS BY CLASS</p>
            <div className="sx-tabs" role="tablist">
              {cols.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === c.id}
                  className={tab === c.id ? 'on' : ''}
                  onClick={() => setTab(c.id)}
                >
                  {c.grade.replace('Grade ', '')} · {c.section}
                </button>
              ))}
            </div>
            <div className="row">
              <button
                type="button"
                className="btn secondary small"
                disabled={pdfBusy}
                onClick={() => downloadPdf([tab || cols[0]?.id || ''])}
              >
                Download this class as PDF
              </button>
              <button
                type="button"
                className="btn ghost small"
                disabled={pdfBusy}
                onClick={() => downloadPdf(cols.map((c) => c.id))}
              >
                Download all {cols.length} classes (one page each)
              </button>
            </div>
            <div className="table-wrap">
              <table className="table sx-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Subject</th>
                    <th>Time</th>
                    <th>Max</th>
                    <th>Pass</th>
                    <th>Format</th>
                  </tr>
                </thead>
                <tbody>
                  {papers
                    .filter((p) => p.classId === (tab || cols[0]?.id))
                    .sort((a, b) => a.date.localeCompare(b.date) || a.slot - b.slot)
                    .map((p) => {
                      const d = detailOf(p);
                      const s = subjectName(p.subjectId);
                      return (
                        <tr key={keyOf(p)}>
                          <td>
                            {fmt(p.date, { weekday: 'short', day: 'numeric', month: 'short' })}
                          </td>
                          <td>
                            <span className={`sx-chip tone-${toneOf(s)}`}>{s}</span>
                          </td>
                          <td>
                            <input
                              type="time"
                              className={d.timeEdited ? 'red' : ''}
                              value={d.startTime}
                              aria-label={`Start time of ${s}`}
                              onChange={(e) =>
                                patch(p, {
                                  startTime: e.target.value,
                                  timeEdited:
                                    e.target.value !==
                                    addMinutes(startTime, p.slot * (duration + 30)),
                                })
                              }
                            />
                          </td>
                          <td>
                            <input
                              className="num"
                              type="number"
                              min={1}
                              max={1000}
                              value={d.maxMarks}
                              aria-label={`Maximum marks for ${s}`}
                              onChange={(e) => patch(p, { maxMarks: Number(e.target.value) })}
                            />
                          </td>
                          <td>
                            <input
                              className="num"
                              type="number"
                              min={0}
                              max={1000}
                              value={d.passMarks}
                              aria-label={`Passing marks for ${s}`}
                              onChange={(e) => patch(p, { passMarks: Number(e.target.value) })}
                            />
                          </td>
                          <td>
                            <select
                              value={d.format}
                              aria-label={`Format of ${s}`}
                              onChange={(e) => patch(p, { format: e.target.value as Format })}
                            >
                              {Object.entries(FORMATS).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            <hr className="sx-rule" />
            <p className="sx-label ink">TELL EVERYONE</p>
            <div className="sx-switches col">
              {(
                [
                  ['students', 'Notify students in their portal'],
                  ['guardians', 'Notify guardians too'],
                  ['teachers', 'Notify class teachers and subject teachers'],
                  ['sms', 'Also send an SMS'],
                ] as const
              ).map(([k, t]) => (
                <label className="check" key={k}>
                  <input
                    type="checkbox"
                    checked={who[k]}
                    onChange={(e) => setWho((w) => ({ ...w, [k]: e.target.checked }))}
                  />
                  <span>{t}</span>
                </label>
              ))}
            </div>
            <div className="sx-preview">
              <p className="sx-label">WHAT STUDENTS WILL SEE IN THEIR BELL</p>
              <div className="sx-note">
                <i aria-hidden />
                <span>
                  <b>Your exam dates have been announced</b>
                  <small>
                    {name || 'The exam'} starts on{' '}
                    {days[0]
                      ? fmt(days[0], {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })
                      : 'its first day'}
                    . Open your date sheet to see each paper, its time and its format.
                  </small>
                  <span className="sx-label">JUST NOW · EXAMS</span>
                </span>
              </div>
            </div>
            {msg && (
              <p role="alert" className="alert">
                {msg}
              </p>
            )}
            <div className="row">
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => setConfirm(true)}
              >
                Announce exam dates →
              </button>
              <button
                className="btn secondary"
                type="button"
                disabled={busy}
                onClick={() => submit(false)}
              >
                Save as draft
              </button>
              <button className="btn ghost" type="button" onClick={() => setStep(3)}>
                Back
              </button>
            </div>
          </section>
          <aside className="sx-slip">
            <p className="sx-label red">READY TO ANNOUNCE</p>
            <p className="sx-big serif">{name || 'Your exam'}</p>
            <p className="sx-sub">
              {days[0] && lastDay
                ? `${fmt(days[0], { weekday: 'short', day: 'numeric', month: 'short' })} to ${fmt(lastDay, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`
                : ''}
            </p>
            <dl className="sx-facts">
              <div>
                <dt>Classes</dt>
                <dd>{cols.length}</dd>
              </div>
              <div>
                <dt>Papers</dt>
                <dd>{papers.length}</dd>
              </div>
              <div>
                <dt>Students told</dt>
                <dd>{who.students ? students : 0}</dd>
              </div>
            </dl>
            <div className="sx-hl">
              <p className="sx-label ink">AFTER YOU ANNOUNCE</p>
              <p>
                Dates and times show on each student’s Results page. Marks are entered later, class
                by class, in the usual way.
              </p>
            </div>
            <p className="note-pen">you can announce a saved draft later from the Results page</p>
          </aside>
        </div>
      )}

      {edit && (
        <PaperDialog
          paper={edit}
          cls={classes.find((c) => c.id === edit.classId) as Cls}
          detail={detailOf(edit)}
          mates={papers.filter((p) => p.classId === edit.classId && keyOf(p) !== keyOf(edit))}
          subjectName={subjectName}
          defaultStart={addMinutes(startTime, edit.slot * (duration + 30))}
          onClose={() => setEdit(null)}
          onSave={(date, d, swapWith) => {
            const other = swapWith ? papers.find((p) => keyOf(p) === swapWith) : undefined;
            setPapers((all) =>
              all.map((p) => {
                if (keyOf(p) === keyOf(edit)) return { ...p, date: other ? other.date : date };
                if (other && keyOf(p) === keyOf(other)) return { ...p, date: edit.date };
                return p;
              }),
            );
            setDetails((all) => {
              const next = {
                ...all,
                [keyOf(edit)]: {
                  ...d,
                  dateEdited: other ? true : date !== edit.date || detailOf(edit).dateEdited,
                },
              };
              if (other) next[keyOf(other)] = { ...detailOf(other), dateEdited: true };
              return next;
            });
            setEdit(null);
          }}
        />
      )}
      {holidayDialog !== null && (
        <HolidayDialog
          preset={holidayDialog}
          start={startDate}
          onClose={() => setHolidayDialog(null)}
          onAdd={addHoliday}
        />
      )}
      {confirm && (
        <Modal
          title={`Announce ${name || 'this exam'}?`}
          kicker="ANNOUNCE"
          onClose={() => setConfirm(false)}
        >
          <p>
            {[
              who.students && `${students} students`,
              who.guardians && 'their guardians',
              who.teachers && 'the class and subject teachers',
            ]
              .filter(Boolean)
              .join(', ') || 'Nobody'}{' '}
            will be told now: “Your exam dates have been announced.” You can still edit a paper
            afterwards.
          </p>
          <div className="row end">
            <button className="btn ghost" type="button" onClick={() => setConfirm(false)}>
              Not yet
            </button>
            <button
              className="btn danger"
              type="button"
              disabled={busy}
              onClick={() => submit(true)}
            >
              {busy ? 'Announcing…' : 'Announce'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Modal({
  title,
  kicker,
  children,
  onClose,
  wide,
}: {
  title: string;
  kicker: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="sx-dim">
      <button
        type="button"
        className="sx-backdrop"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        className={`sx-dialog${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <p className="sx-label red">{kicker}</p>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function HolidayDialog({
  preset,
  start,
  onClose,
  onAdd,
}: {
  preset: string;
  start: string;
  onClose: () => void;
  onAdd: (h: Holiday, shift: boolean) => void;
}) {
  const [date, setDate] = useState(start);
  const [nm, setNm] = useState(preset);
  const [shift, setShift] = useState(true);
  return (
    <Modal
      title={preset ? 'Add a gap day' : 'Add a holiday'}
      kicker={preset ? 'ADD A GAP DAY' : 'ADD A HOLIDAY'}
      onClose={onClose}
    >
      <p>
        No papers will be set on this day. It shows on the date sheet and on students’ pages as a
        holiday.
      </p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (date && nm.trim()) onAdd({ date, name: nm.trim() }, shift);
        }}
      >
        <div className="sx-row">
          <label>
            Date
            <DateInput value={date} onChange={setDate} required />
          </label>
          <label>
            Name
            <input
              value={nm}
              onChange={(e) => setNm(e.target.value)}
              required
              maxLength={100}
              placeholder="e.g. Staff training day"
            />
          </label>
        </div>
        <label className="check">
          <input type="radio" name="shift" checked={shift} onChange={() => setShift(true)} />
          <span>Move later papers down a day (recommended)</span>
        </label>
        <label className="check">
          <input type="radio" name="shift" checked={!shift} onChange={() => setShift(false)} />
          <span>Keep every other date as it is</span>
        </label>
        <div className="row end">
          <button className="btn ghost" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn danger" type="submit">
            Add holiday
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PaperDialog({
  paper,
  cls,
  detail,
  mates,
  subjectName,
  defaultStart,
  onClose,
  onSave,
}: {
  paper: Paper;
  cls: Cls;
  detail: Detail;
  mates: Paper[];
  subjectName: (id: string) => string;
  defaultStart: string;
  onClose: () => void;
  onSave: (date: string, d: Detail, swapWith?: string) => void;
}) {
  const [date, setDate] = useState(paper.date);
  const [d, setD] = useState(detail);
  const [swap, setSwap] = useState('');
  const bad = d.passMarks > d.maxMarks;
  return (
    <Modal
      wide
      title={subjectName(paper.subjectId)}
      kicker={`EDIT PAPER  ·  ${label(cls).toUpperCase()}`}
      onClose={onClose}
    >
      <p>Change this one paper. The other papers of the class stay where they are.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!bad)
            onSave(
              date,
              { ...d, timeEdited: d.timeEdited || d.startTime !== defaultStart },
              swap || undefined,
            );
        }}
      >
        <div className="sx-row">
          <label>
            Date
            <DateInput value={date} onChange={setDate} required />
          </label>
          <label>
            Starts at
            <input
              type="time"
              value={d.startTime}
              onChange={(e) => setD({ ...d, startTime: e.target.value, timeEdited: true })}
              required
            />
          </label>
        </div>
        <div className="sx-row three">
          <label>
            Length (minutes)
            <input
              className="num"
              type="number"
              min={5}
              max={600}
              value={d.durationMin}
              onChange={(e) =>
                setD({ ...d, durationMin: Number(e.target.value), timeEdited: true })
              }
            />
          </label>
          <label>
            Format
            <select
              value={d.format}
              onChange={(e) => setD({ ...d, format: e.target.value as Format })}
            >
              {Object.entries(FORMATS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Max marks
            <input
              className="num"
              type="number"
              min={1}
              max={1000}
              value={d.maxMarks}
              onChange={(e) => setD({ ...d, maxMarks: Number(e.target.value) })}
            />
          </label>
          <label>
            Pass marks
            <input
              className="num"
              type="number"
              min={0}
              max={1000}
              value={d.passMarks}
              onChange={(e) => setD({ ...d, passMarks: Number(e.target.value) })}
            />
          </label>
        </div>
        {bad && (
          <p role="alert" className="alert">
            Pass marks cannot be more than the maximum.
          </p>
        )}
        <label>
          Or swap days with
          <select value={swap} onChange={(e) => setSwap(e.target.value)}>
            <option value="">—</option>
            {mates.map((m) => (
              <option key={keyOf(m)} value={keyOf(m)}>
                {subjectName(m.subjectId)},{' '}
                {fmt(m.date, { weekday: 'short', day: 'numeric', month: 'short' })}
              </option>
            ))}
          </select>
        </label>
        <div className="row end">
          <button className="btn ghost" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn danger" type="submit" disabled={bad}>
            Save paper
          </button>
        </div>
      </form>
    </Modal>
  );
}
