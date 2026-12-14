import { invalid } from '../../../platform/errors/app-error.js';

/** Dates here are plain `YYYY-MM-DD` strings in the institute's calendar (Asia/Karachi), never Date objects. */
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (d: string, n: number) => iso(utc(d) + n * DAY);
export const firstOfMonth = (d: string) => `${d.slice(0, 7)}-01`;
/** Last day of d's month. */
export const endOfMonth = (d: string) => addDays(addMonths(firstOfMonth(d), 1), -1);
export function addMonths(d: string, n: number): string {
  const [y, m] = d.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-01`;
}
export const isValidDate = (d: string) => ISO.test(d) && iso(utc(d)) === d;

/** Today's date in Asia/Karachi (UTC+5, no daylight saving). */
export const pktToday = (now: Date = new Date()) => iso(now.getTime() + 5 * 3_600_000);

export const PERIODS = [
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
] as const;
export type Period = (typeof PERIODS)[number];

/** The relative range a scheduled report uses, worked out again on every run. */
export function periodRange(period: Period, today: string): { from: string; to: string } {
  switch (period) {
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'last_7_days':
      return { from: addDays(today, -7), to: addDays(today, -1) };
    case 'last_30_days':
      return { from: addDays(today, -30), to: addDays(today, -1) };
    case 'this_month':
      return { from: firstOfMonth(today), to: today };
    case 'last_month': {
      const first = addMonths(firstOfMonth(today), -1);
      return { from: first, to: endOfMonth(first) };
    }
  }
}

/** The widest range one report run covers. */
export const MAX_DAYS = 366;

/** A range asked for by a person: both dates or neither (then the last 30 days up to today). */
export function resolveRange(
  q: { from?: string; to?: string },
  today: string,
): { from: string; to: string } {
  const to = q.to ?? today;
  const from = q.from ?? addDays(to, -29);
  if (!isValidDate(from)) throw invalid('from', 'not a date');
  if (!isValidDate(to)) throw invalid('to', 'not a date');
  if (from > to) throw invalid('from', 'must not be after the end date');
  if ((utc(to) - utc(from)) / DAY >= MAX_DAYS) throw invalid('to', `at most ${MAX_DAYS} days`);
  return { from, to };
}

/**
 * When a schedule next fires after `after` (Asia/Karachi wall clock, hour 0-23): daily; weekly on an
 * ISO weekday (1 = Monday); monthly on a day of month 1-28.
 */
export function nextRunAt(
  s: {
    frequency: 'daily' | 'weekly' | 'monthly';
    weekday?: number | null;
    dayOfMonth?: number | null;
    hour: number;
  },
  after: Date,
): Date {
  const pkt = after.getTime() + 5 * 3_600_000; // wall clock as if UTC
  const day = iso(pkt);
  const at = (d: string) => utc(d) + s.hour * 3_600_000 - 5 * 3_600_000;
  for (let i = 0; i <= 62; i++) {
    const d = addDays(day, i);
    const ok =
      s.frequency === 'daily' ||
      (s.frequency === 'weekly' && ((new Date(utc(d)).getUTCDay() + 6) % 7) + 1 === s.weekday) ||
      (s.frequency === 'monthly' && Number(d.slice(8)) === s.dayOfMonth);
    if (ok && at(d) > after.getTime()) return new Date(at(d));
  }
  throw new Error('schedule has no next run');
}
