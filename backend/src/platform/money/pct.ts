/**
 * The one rounding rule for percentages of money (spec 4.2): amounts are integer paisa, rates are
 * basis points (1250 = 12.50%), the result is rounded HALF AWAY FROM ZERO, and only once per line,
 * never on a total. Use this everywhere a rate meets an amount, so every module rounds alike.
 *
 *   pct(10_001, 1250) === 1250      // 1250.125 -> 1250
 *   pct(-10_001, 1250) === -1250    // away from zero, not towards +infinity
 *   pct(3, 5000) === 2              // 1.5 -> 2
 *
 * Plain number arithmetic is exact here: an int4 amount (< 2^31) times 10 000 stays below 2^53.
 * Use `pctBig` for a bigint total (run totals, reports), which is the only case that can exceed it.
 */
export function pct(amountMinor: number, bps: number): number {
  if (!Number.isSafeInteger(amountMinor)) throw new RangeError('amountMinor must be an integer');
  if (!Number.isSafeInteger(bps)) throw new RangeError('bps must be an integer');
  const product = amountMinor * bps;
  if (!Number.isSafeInteger(product))
    throw new RangeError('amount x bps is too large for pct(); use pctBig');
  const half = Math.floor((Math.abs(product) + 5000) / 10_000);
  return product < 0 ? -half : half;
}

/** `pct` for bigint amounts. Same rule, no overflow. */
export function pctBig(amountMinor: bigint, bps: bigint | number): bigint {
  const product = amountMinor * BigInt(bps);
  const abs = product < 0n ? -product : product;
  const half = (abs + 5000n) / 10_000n;
  return product < 0n ? -half : half;
}
