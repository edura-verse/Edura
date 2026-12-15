/** Basis points (1250 = 12.50%) of a whole, half away from zero, from exact integers. null when the whole is 0. */
export function rateBps(part: number | bigint, whole: number | bigint): number | null {
  const p = BigInt(part);
  const w = BigInt(whole);
  if (w <= 0n) return null;
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const q = (abs * 20000n + w) / (2n * w);
  return Number(neg ? -q : q);
}
