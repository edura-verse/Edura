/**
 * The random date sheet for "Schedule exams". Pure and seeded, so "Shuffle again" is a new seed and a
 * test can pin the result.
 *
 * Each class sits every one of its own subjects once. Sections of the same grade (same class name)
 * are arranged one of two ways:
 *  - `same`:   every section sits the same subject on the same day;
 *  - `rotate`: on any day the sections sit different subjects, and over the exam every section
 *              sits every subject (a Latin rectangle over a shuffled subject order).
 */
export type SectionMode = 'same' | 'rotate';

export interface SheetClass {
  classId: string;
  /** The grade, e.g. "Grade 1": classes with the same grade are its sections. */
  grade: string;
  section: string;
  subjects: { subjectId: string; name: string }[];
}

export interface SheetInput {
  classes: SheetClass[];
  /** First day an exam may fall on, YYYY-MM-DD. */
  startDate: string;
  skipWeekends: boolean;
  /** Days with no papers (calendar holidays and the holidays the user added), YYYY-MM-DD. */
  skipDates: string[];
  /** How many papers one class sits in a day (1 to 3). */
  papersPerDay: number;
  /** Per grade; a grade not listed is `same`. */
  modes: Record<string, SectionMode>;
  seed: number;
  /** false = keep the subjects in name order (the "I will enter the dates" start). Default true. */
  random?: boolean;
}

export interface SheetPaper {
  classId: string;
  subjectId: string;
  date: string;
  /** 0 for the first paper of the day, 1 for the second... */
  slot: number;
}

export interface SheetResult {
  /** Every exam day used, in order. */
  days: string[];
  papers: SheetPaper[];
}

/** Small seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], next: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

const DAY = 86_400_000;
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The next `count` exam days from `start`: weekends and listed dates are left out. */
export function examDays(
  start: string,
  count: number,
  skipWeekends: boolean,
  skipDates: string[],
): string[] {
  const skip = new Set(skipDates);
  const out: string[] = [];
  let t = parse(start);
  // A guard, not a limit anyone reaches: 400 calendar days of skipping.
  for (let guard = 0; out.length < count && guard < 400; guard++, t += DAY) {
    const dow = new Date(t).getUTCDay();
    if (skipWeekends && (dow === 0 || dow === 6)) continue;
    const d = fmt(t);
    if (skip.has(d)) continue;
    out.push(d);
  }
  return out;
}

export function generateDateSheet(input: SheetInput): SheetResult {
  const next = rng(input.seed);
  const perDay = Math.min(3, Math.max(1, Math.floor(input.papersPerDay)));
  const byGrade = new Map<string, SheetClass[]>();
  for (const c of input.classes) byGrade.set(c.grade, [...(byGrade.get(c.grade) ?? []), c]);

  // slot k (0-based) of a grade is day floor(k / perDay), paper slot k % perDay
  const plan: { classId: string; subjectId: string; k: number }[] = [];
  let maxSlots = 0;
  for (const [grade, sections] of byGrade) {
    const names = new Map<string, string>();
    for (const s of sections) for (const x of s.subjects) names.set(x.subjectId, x.name);
    const byName = [...names.keys()].sort((x, y) =>
      (names.get(x) as string).localeCompare(names.get(y) as string),
    );
    const order = input.random === false ? byName : shuffle(byName, next);
    const m = order.length;
    maxSlots = Math.max(maxSlots, m);
    const rotate = input.modes[grade] === 'rotate' && sections.length > 1;
    sections.forEach((sec, si) => {
      const has = new Set(sec.subjects.map((x) => x.subjectId));
      for (let k = 0; k < m; k++) {
        const subjectId = order[rotate ? (k + si) % m : k] as string;
        if (has.has(subjectId)) plan.push({ classId: sec.classId, subjectId, k });
      }
    });
  }
  const days = examDays(
    input.startDate,
    Math.ceil(maxSlots / perDay),
    input.skipWeekends,
    input.skipDates,
  );
  const papers: SheetPaper[] = plan.map((p) => ({
    classId: p.classId,
    subjectId: p.subjectId,
    date: days[Math.floor(p.k / perDay)] as string,
    slot: p.k % perDay,
  }));
  return { days, papers };
}

/** "HH:MM" plus minutes, wrapped inside the day. */
export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const t = (h * 60 + m + minutes) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
