/**
 * Percent of an amount, in basis points (1250 = 12.50%), rounded half away from zero once per line.
 * os-s2: a local copy until Stage 1's shared pct() lands; swap the import then (same signature).
 */
export function pct(amountMinor: number, bps: number): number {
  const n = Math.abs(amountMinor) * bps;
  const r = Math.floor((n + 5000) / 10_000);
  return amountMinor < 0 ? -r : r;
}

/** Spreads `total` over `n` parts as evenly as whole paisa allow; the first parts take the odd paisa. */
export function splitEvenly(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const extra = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}
