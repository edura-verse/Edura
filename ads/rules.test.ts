import { describe, expect, it } from 'vitest';
import { adGapMs, shouldShowAd } from './rules';

const MIN = 60_000;

describe('ads', () => {
  it('gives each plan its gap: Basic 3 min, Standard 7.5 min, Enterprise and trials none', () => {
    expect(adGapMs({ key: 'basic', trial: false })).toBe(3 * MIN);
    expect(adGapMs({ key: 'standard', trial: false })).toBe(7.5 * MIN);
    expect(adGapMs({ key: 'enterprise', trial: false })).toBeNull();
    expect(adGapMs({ key: 'basic', trial: true })).toBeNull();
    expect(adGapMs(null)).toBeNull();
  });

  it('shows Free the same ads as Basic', () => {
    expect(adGapMs({ key: 'free', trial: false })).toBe(3 * MIN);
  });

  it('shows an ad only once the gap has passed', () => {
    const gap = 3 * MIN;
    expect(shouldShowAd(gap, '/academics/timetable', null, 0)).toBe(true);
    expect(shouldShowAd(gap, '/academics/timetable', 0, 2 * MIN)).toBe(false);
    expect(shouldShowAd(gap, '/academics/timetable', 0, 3 * MIN)).toBe(true);
    expect(shouldShowAd(null, '/academics/timetable', null, 0)).toBe(false);
  });

  it('never stands in front of quizzes, fees or the plan page', () => {
    for (const href of ['/quizzes', '/fees', '/fees/vouchers', '/admin/subscription']) {
      expect(shouldShowAd(MIN, href, null, 0)).toBe(false);
    }
    expect(shouldShowAd(MIN, '/feesx', null, 0)).toBe(true);
  });
});
