/**
 * A timestamptz read through `tx.execute` arrives as a string like "2026-12-14 00:02:05.123+00"
 * (drizzle's driver does not build Date objects for raw queries), but as a Date from some other
 * paths. This turns either into an ISO 8601 string for JSON.
 */
export function iso(v: Date | string): string {
  if (v instanceof Date) return v.toISOString();
  const t = v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
  return new Date(t).toISOString();
}
export const isoOrNull = (v: Date | string | null): string | null => (v === null ? null : iso(v));
