import { pct } from './money.js';

export type ConcessionKind = 'scholarship' | 'discount' | 'concession' | 'sibling_discount';

export interface Concession {
  id: string;
  kind: ConcessionKind;
  /** Exactly one of bps (of the voucher) or fixedMinor (per voucher). */
  bps: number | null;
  fixedMinor: number | null;
  /** Null: every fee head. */
  feeHeadId: string | null;
  fromDate: string;
  toDate: string | null;
  reason: string;
}

export interface Reduction {
  concessionId: string | null;
  kind: ConcessionKind;
  /** Negative: it lowers what the voucher costs. */
  amountMinor: number;
  reason: string;
}

/** Does the concession cover a voucher for this fee head, due on this date? Dates are YYYY-MM-DD. */
export const applies = (c: Concession, headId: string | null, dueOn: string) =>
  (c.feeHeadId === null || c.feeHeadId === headId) &&
  c.fromDate <= dueOn &&
  (c.toDate === null || dueOn <= c.toDate);

/**
 * What the standing concessions take off one voucher worth `grossMinor`. Every concession is worked on
 * the voucher's own amount (they do not compound), in the order given, and together they never take
 * more than the voucher is worth: a later one is cut short, or dropped, once nothing is left.
 */
export function reductionsFor(
  grossMinor: number,
  headId: string | null,
  dueOn: string,
  concessions: Concession[],
): Reduction[] {
  let left = grossMinor;
  const out: Reduction[] = [];
  for (const c of concessions) {
    if (!applies(c, headId, dueOn)) continue;
    const want = c.bps !== null ? pct(grossMinor, c.bps) : (c.fixedMinor ?? 0);
    const take = Math.min(want, left);
    if (take <= 0) continue;
    left -= take;
    out.push({ concessionId: c.id, kind: c.kind, amountMinor: -take, reason: c.reason });
  }
  return out;
}

export interface SiblingRule {
  enabled: boolean;
  secondBps: number;
  thirdBps: number;
  /** Null: every fee head. */
  headId: string | null;
}

/**
 * A student's place among the active children of their family (admission order, then id) and the
 * basis points the sibling rule takes off for it: nothing for the first child, secondBps for the
 * second, thirdBps for the third and later ones.
 */
export function siblingBps(
  rule: SiblingRule,
  family: { userId: string; createdAt: string }[],
  userId: string,
): number {
  if (!rule.enabled) return 0;
  const ordered = [...family].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.userId.localeCompare(b.userId),
  );
  const rank = ordered.findIndex((s) => s.userId === userId) + 1;
  return rank <= 1 ? 0 : rank === 2 ? rule.secondBps : rule.thirdBps;
}
