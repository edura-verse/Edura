/** Ratings run 1 (poor) to 5 (outstanding). */
export const MAX_RATING = 5;

/**
 * The weighted score of an appraisal in basis points of the top mark (10 000 = 5 on every
 * criterion). Weights are basis points that add up to 10 000; the sum is divided once, at the end.
 * Integer arithmetic only: the same ratings always give the same score.
 */
export function weightedScoreBps(
  criteria: readonly { id: string; weightBps: number }[],
  ratings: ReadonlyMap<string, number>,
): number {
  let sum = 0;
  for (const c of criteria) {
    const r = ratings.get(c.id);
    if (r === undefined) throw new Error(`no rating for criterion ${c.id}`);
    sum += r * c.weightBps;
  }
  // sum / 10 000 is the average rating; as a share of the top mark that is sum / (10 000 * 5) = sum / 5 bps.
  return Math.round(sum / MAX_RATING);
}

/** Weights typed as percentages (two decimals at most) to basis points, or null if they are not valid. */
export function percentToBps(p: number): number | null {
  const bps = Math.round(p * 100);
  return Math.abs(bps - p * 100) < 1e-6 && bps >= 1 && bps <= 10_000 ? bps : null;
}
