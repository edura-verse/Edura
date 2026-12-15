import { describe, expect, it } from 'vitest';
import { pct, pctBig } from './pct.js';

describe('pct: basis points of paisa, half away from zero', () => {
  it.each([
    // [amount, bps, expected]
    [10_000, 1250, 1250], // exact
    [10_001, 1250, 1250], // 1250.125 -> down
    [10_004, 1250, 1251], // 1250.5 -> up (half away from zero)
    [3, 5000, 2], // 1.5 -> 2
    [1, 5000, 1], // 0.5 -> 1
    [1, 4999, 0], // 0.4999 -> 0
    [99, 3333, 33], // 32.9967 -> 33
    [100, 3333, 33], // 33.33 -> 33
    [101, 3333, 34], // 33.6633 -> 34
    [0, 1250, 0],
    [12_345, 0, 0],
    [12_345, 10_000, 12_345], // 100%
    [-3, 5000, -2], // away from zero, not towards +infinity
    [-1, 5000, -1],
    [-10_004, 1250, -1251],
    [2_147_483_647, 10_000, 2_147_483_647], // int4 max at 100% stays exact
    [2_147_483_647, 3333, 715_756_300], // 715756299.5451 -> up; exact near the int4 cap
  ])('pct(%i, %i) = %i', (amount, bps, want) => {
    expect(pct(amount, bps)).toBe(want);
  });

  it('is applied once per line: lines rounded then summed differ from a rounded total', () => {
    const lines = [101, 101, 101].map((a) => pct(a, 3333));
    expect(lines).toEqual([34, 34, 34]);
    expect(lines.reduce((a, b) => a + b, 0)).toBe(102);
    expect(pct(303, 3333)).toBe(101); // the total would be 101: that is why the rule says per line
  });

  it('refuses non-integers and values that would lose precision', () => {
    expect(() => pct(10.5, 100)).toThrow(RangeError);
    expect(() => pct(100, 12.5)).toThrow(RangeError);
    expect(() => pct(Number.NaN, 100)).toThrow(RangeError);
    expect(() => pct(Number.MAX_SAFE_INTEGER, 10_000)).toThrow(RangeError);
  });

  it('pctBig gives the same answers and handles totals past 2^53', () => {
    expect(pctBig(10_004n, 1250)).toBe(1251n);
    expect(pctBig(-10_004n, 1250n)).toBe(-1251n);
    expect(pctBig(90_000_000_000_000_000n, 1250)).toBe(11_250_000_000_000_000n);
    for (const [a, b] of [
      [3, 5000],
      [101, 3333],
      [99, 3333],
    ] as const)
      expect(pctBig(BigInt(a), b)).toBe(BigInt(pct(a, b)));
  });
});
