import { describe, expect, it } from 'vitest';
import { percentToBps, weightedScoreBps } from './appraisal-score.js';

const crit = (...w: number[]) => w.map((weightBps, i) => ({ id: `c${i}`, weightBps }));
const rate = (...r: number[]) => new Map(r.map((x, i) => [`c${i}`, x]));

describe('weightedScoreBps', () => {
  it('top marks everywhere is 10 000, the lowest is 2 000', () => {
    expect(weightedScoreBps(crit(5000, 3000, 2000), rate(5, 5, 5))).toBe(10_000);
    expect(weightedScoreBps(crit(5000, 3000, 2000), rate(1, 1, 1))).toBe(2_000);
  });
  it('hand-worked: 50% x 4, 30% x 3, 20% x 5 = 3.9 of 5 = 7 800 bps', () => {
    expect(weightedScoreBps(crit(5000, 3000, 2000), rate(4, 3, 5))).toBe(7_800);
  });
  it('hand-worked with a rounding step: 33.33% x3 + 33.33% x4 + 33.34% x5 = 3.9999 avg = 7 999.8 -> 8 000', () => {
    expect(weightedScoreBps(crit(3333, 3333, 3334), rate(3, 4, 5))).toBe(8_000);
  });
  it('a missing rating is a programming error, not a zero', () => {
    expect(() => weightedScoreBps(crit(10_000), new Map())).toThrow();
  });
});

describe('percentToBps', () => {
  it('accepts up to two decimals and rejects the rest', () => {
    expect(percentToBps(33.33)).toBe(3333);
    expect(percentToBps(100)).toBe(10_000);
    expect(percentToBps(0.01)).toBe(1);
    expect(percentToBps(0)).toBeNull();
    expect(percentToBps(33.333)).toBeNull();
    expect(percentToBps(100.01)).toBeNull();
    expect(percentToBps(-5)).toBeNull();
  });
});
