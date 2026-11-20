import { describe, expect, it } from 'vitest';
import { addDays, quizScorePoints, skillStatus, streakFrom, trophyFor } from './rules.js';
import { NEW_ITEM, qualityOf, sm2 } from './spaced.js';

describe('trophies', () => {
  it('follow the documented bands exactly', () => {
    expect(trophyFor(100)).toBe('platinum');
    expect(trophyFor(90)).toBe('platinum');
    expect(trophyFor(89.9)).toBe('gold');
    expect(trophyFor(80)).toBe('gold');
    expect(trophyFor(79.9)).toBe('silver');
    expect(trophyFor(65)).toBe('silver');
    expect(trophyFor(64.9)).toBe('bronze');
    expect(trophyFor(50)).toBe('bronze');
    expect(trophyFor(49.9)).toBeNull();
  });
  it('quiz score points are one per ten percent, clamped', () => {
    expect([0, 49, 50, 95, 100, 150, -5].map(quizScorePoints)).toEqual([0, 5, 5, 10, 10, 10, 0]);
  });
});

describe('mastery', () => {
  it('needs enough answers before judging', () => {
    expect(skillStatus(2, 0)).toBe('learning'); // too few to call weak
    expect(skillStatus(3, 0.4)).toBe('weak');
    expect(skillStatus(3, 0.5)).toBe('learning'); // exactly 50% is not weak
    expect(skillStatus(4, 1)).toBe('learning'); // too few to call mastered
    expect(skillStatus(5, 0.85)).toBe('mastered');
    expect(skillStatus(20, 0.84)).toBe('learning');
  });
});

describe('streaks', () => {
  const day = (n: number) => addDays('2026-11-18', n);
  it('counts consecutive days ending today', () => {
    expect(streakFrom([day(0), day(-1), day(-2)], day(0))).toBe(3);
  });
  it('keeps yesterday’s streak alive until today ends, and breaks it after a missed day', () => {
    expect(streakFrom([day(-1), day(-2)], day(0))).toBe(2);
    expect(streakFrom([day(-2), day(-3)], day(0))).toBe(0); // yesterday was missed
    expect(streakFrom([day(0), day(-2)], day(0))).toBe(1); // a gap ends the run
    expect(streakFrom([], day(0))).toBe(0);
  });
  it('is correct across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(streakFrom(['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01')).toBe(3);
  });
});

describe('spaced repetition (SM-2)', () => {
  const today = '2026-11-18';
  it('maps the share of marks to a 0 to 5 quality', () => {
    expect([0, 0.5, 0.6, 1].map(qualityOf)).toEqual([0, 3, 3, 5]);
  });
  it('grows the gap 1 day, 6 days, then by the ease factor', () => {
    const a = sm2(NEW_ITEM, 5, today);
    expect([a.intervalDays, a.reps, a.dueOn]).toEqual([1, 1, '2026-11-19']);
    const b = sm2(a, 5, '2026-11-19');
    expect([b.intervalDays, b.reps]).toEqual([6, 2]);
    const c = sm2(b, 5, '2026-11-25');
    expect(c.intervalDays).toBe(Math.round(6 * b.ease));
    expect(c.reps).toBe(3);
  });
  it('sends a miss back to tomorrow and restarts the run', () => {
    const grown = sm2(sm2(sm2(NEW_ITEM, 5, today), 5, today), 5, today);
    const missed = sm2(grown, 1, today);
    expect([missed.reps, missed.intervalDays, missed.lapses, missed.dueOn]).toEqual([
      0,
      1,
      1,
      '2026-11-19',
    ]);
  });
  it('lowers the ease after hard answers, raises it after easy ones, never below 1.3', () => {
    expect(sm2(NEW_ITEM, 5, today).ease).toBe(2.6);
    expect(sm2(NEW_ITEM, 4, today).ease).toBe(2.5);
    expect(sm2(NEW_ITEM, 3, today).ease).toBe(2.36);
    let s = NEW_ITEM;
    for (let i = 0; i < 30; i++) s = sm2(s, 0, today);
    expect(s.ease).toBe(1.3);
  });
  it('matches the published SM-2 ease formula for each quality', () => {
    for (const [q, expected] of [
      [5, 2.6],
      [4, 2.5],
      [3, 2.36],
      [2, 2.18],
      [1, 1.96],
      [0, 1.7],
    ] as const) {
      expect(sm2(NEW_ITEM, q, today).ease).toBe(expected);
    }
  });
});
