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

/** An ISO timestamp as "5 Jan 2026", the day it was in Pakistan. */
export const fmtDay = (iso: string): string =>
  fmtDate(new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }));
/** An ISO timestamp as "8 Dec 2026, 09:56", in Pakistan time. */
export const fmtDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Today in Pakistan, as YYYY-MM-DD (the school day the app works in). */
export const todayPk = (): string =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

export function groupBy<T>(rows: T[], key: (r: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m.entries()];
}

/** An ISO timestamp as the "YYYY-MM-DDTHH:mm" text a datetime-local box needs, in the browser's own time zone. */
export const toLocalInput = (iso: string | null): string => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
