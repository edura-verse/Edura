// os-s4: payroll rounding. `pct` is Stage 1's shared helper (half away from zero, once per line, never
// on a total); the rest are payroll's own small helpers.
export { pct } from '../../../platform/money/pct.js';

/** `n / d` rounded half away from zero (integers only; `d` > 0). */
export function divRound(n: number, d: number): number {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d <= 0)
    throw new RangeError('divRound needs integers and a positive divisor');
  const q = Math.floor((Math.abs(n) * 2 + d) / (2 * d));
  return n < 0 ? -q : q;
}

/** "PKR 1,612" or "PKR 1,612.50": whole rupees drop the paisa, anything else shows two places. */
export function pkr(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const rupees = Math.floor(abs / 100).toLocaleString('en-US');
  const paisa = abs % 100;
  return `${sign}PKR ${rupees}${paisa ? `.${String(paisa).padStart(2, '0')}` : ''}`;
}

/** Basis points as a percentage: 4000 -> "40%", 1250 -> "12.5%". */
export const pctText = (bps: number): string => `${Number((bps / 100).toFixed(2))}%`;
