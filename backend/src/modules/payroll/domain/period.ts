/** A payroll month is a `YYYY-MM` text, as fee periods are. Everything here is calendar arithmetic in UTC. */
export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function daysInMonth(period: string): number {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export const firstDay = (period: string): string => `${period}-01`;
export const lastDay = (period: string): string =>
  `${period}-${String(daysInMonth(period)).padStart(2, '0')}`;

/** The period `n` months after `period` (n may be negative). */
export function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
