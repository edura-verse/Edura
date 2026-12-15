import type { GenInput, GenInterval } from './types.js';

/**
 * The week as a flat list of teaching slots: slot = dayIndex * P + periodIndex, where periods are
 * the non-break periods in clock order. Solver-side helper (the independent validator does not use it).
 */
export interface Slots {
  days: number[];
  /** Teaching (non-break) periods in clock order. */
  periodIds: string[];
  P: number;
  D: number;
  S: number;
  day: Int32Array;
  pIdx: Int32Array;
  start: Int32Array;
  end: Int32Array;
  /** adjacentNext[s] = the next slot of the same day follows s with no break between. */
  adjacentNext: Uint8Array;
  slotOf(day: number, periodId: string): number;
}

export function buildSlots(input: GenInput): Slots {
  const all = [...input.periods].sort((a, b) => a.startMin - b.startMin || a.periodNo - b.periodNo);
  const teaching = all.filter((p) => !p.isBreak);
  const days = [...new Set(input.days)].sort((a, b) => a - b);
  const P = teaching.length;
  const D = days.length;
  const S = P * D;
  const day = new Int32Array(S);
  const pIdx = new Int32Array(S);
  const start = new Int32Array(S);
  const end = new Int32Array(S);
  const adjacentNext = new Uint8Array(S);
  // Teaching period i and i+1 are adjacent when they are neighbours in the full plan (no break between).
  const adjPeriod: boolean[] = teaching.map((p, i) => {
    const next = teaching[i + 1];
    if (!next) return false;
    const at = all.indexOf(p);
    return all[at + 1] === next;
  });
  for (let d = 0; d < D; d++)
    for (let p = 0; p < P; p++) {
      const s = d * P + p;
      const per = teaching[p];
      if (!per) continue;
      day[s] = days[d] as number;
      pIdx[s] = p;
      start[s] = per.startMin;
      end[s] = per.endMin;
      adjacentNext[s] = adjPeriod[p] ? 1 : 0;
    }
  const byKey = new Map<string, number>();
  for (let d = 0; d < D; d++)
    for (let p = 0; p < P; p++) byKey.set(`${days[d]}|${teaching[p]?.id}`, d * P + p);
  return {
    days,
    periodIds: teaching.map((p) => p.id),
    P,
    D,
    S,
    day,
    pIdx,
    start,
    end,
    adjacentNext,
    slotOf: (dy, periodId) => byKey.get(`${dy}|${periodId}`) ?? -1,
  };
}

/** teachers x slots matrix: 1 where any interval of the teacher overlaps the slot's clock time. */
export function overlapMatrix(
  sl: Slots,
  intervals: GenInterval[],
  teacherIndex: Map<string, number>,
  T: number,
): Uint8Array {
  const m = new Uint8Array(T * sl.S);
  for (const iv of intervals) {
    const t = teacherIndex.get(iv.teacherId);
    if (t === undefined) continue;
    for (let s = 0; s < sl.S; s++)
      if (
        sl.day[s] === iv.day &&
        (sl.start[s] as number) < iv.endMin &&
        (sl.end[s] as number) > iv.startMin
      )
        m[t * sl.S + s] = 1;
  }
  return m;
}
