/** Paisa -> "PKR 1,500" (whole rupees; fractions only when present). */
export const pkr = (minor: number): string =>
  `PKR ${(minor / 100).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;

/** "2026-01-05" -> "5 Jan 2026". Date-only strings are shown as written, never shifted by time zone. */
export const fmtDate = (iso: string | null): string => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y as number, (m as number) - 1, d)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

/** The zone every date is shown and entered in, whatever the browser's own settings say. */
const ZONE = 'Asia/Karachi';

/** An ISO timestamp as "5 Jan 2026", the day it was in Pakistan. */
export const fmtDay = (iso: string): string =>
  fmtDate(new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONE }));
/** An ISO timestamp as "8 Dec 2026, 09:56", in Pakistan time. */
export const fmtDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Today in Pakistan, as YYYY-MM-DD (the school day the app works in). */
export const todayPk = (): string => new Date().toLocaleDateString('en-CA', { timeZone: ZONE });

export function groupBy<T>(rows: T[], key: (r: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m.entries()];
}

/**
 * An ISO timestamp as the "YYYY-MM-DDTHH:mm" text a date-and-time field takes, in Pakistan time.
 * Pakistan has no daylight saving, so it is always 5 hours ahead of UTC.
 */
export const toZonedInput = (iso: string | null): string =>
  iso ? new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString().slice(0, 16) : '';

/** What a date-and-time field holds (Pakistan time) as the ISO timestamp the API takes. */
export const zonedToIso = (local: string): string => new Date(`${local}:00+05:00`).toISOString();

/** A course's class as one line ("Grade 5 — Primary"), or '' for a course with no class. */
export const courseClass = (c: { className?: string | null; sectionName?: string | null }) =>
  [c.className, c.sectionName].filter(Boolean).join(' — ');

/** A course as a list shows it: the same subject is taught in several classes, so name the class. */
export const courseLabel = (c: {
  name: string;
  className?: string | null;
  sectionName?: string | null;
}) => [c.name, courseClass(c)].filter(Boolean).join(' · ');
