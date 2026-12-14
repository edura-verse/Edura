import { expect, it } from 'vitest';
import { addDays, nextRunAt, periodRange, pktToday, resolveRange } from './range.js';

it('Asia/Karachi today rolls over at 19:00 UTC', () => {
  expect(pktToday(new Date('2026-12-13T18:59:00Z'))).toBe('2026-12-13');
  expect(pktToday(new Date('2026-12-13T19:00:00Z'))).toBe('2026-12-14');
});

it('relative periods, month ends and the leap day', () => {
  expect(periodRange('yesterday', '2028-03-01')).toEqual({ from: '2028-02-29', to: '2028-02-29' });
  expect(periodRange('last_7_days', '2026-12-14')).toEqual({
    from: '2026-12-07',
    to: '2026-12-13',
  });
  expect(periodRange('this_month', '2026-12-14')).toEqual({ from: '2026-12-01', to: '2026-12-14' });
  expect(periodRange('last_month', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  expect(periodRange('last_month', '2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
});

it('a typed range is checked; the default is the last 30 days', () => {
  expect(resolveRange({}, '2026-12-30')).toEqual({ from: '2026-12-01', to: '2026-12-30' });
  expect(() => resolveRange({ from: '2026-02-30', to: '2026-03-01' }, '2026-12-30')).toThrow();
  expect(() => resolveRange({ from: '2026-03-02', to: '2026-03-01' }, '2026-12-30')).toThrow();
  expect(() => resolveRange({ from: '2024-01-01', to: '2026-01-01' }, '2026-12-30')).toThrow();
  expect(resolveRange({ from: '2026-01-01', to: '2026-12-31' }, '2026-12-30').to).toBe(
    '2026-12-31',
  );
});

it('schedules fire at the Karachi hour, around midnight and month ends', () => {
  // daily 07:00 PKT = 02:00 UTC
  expect(
    nextRunAt({ frequency: 'daily', hour: 7 }, new Date('2026-12-13T01:59:00Z')).toISOString(),
  ).toBe('2026-12-13T02:00:00.000Z');
  expect(
    nextRunAt({ frequency: 'daily', hour: 7 }, new Date('2026-12-13T02:00:00Z')).toISOString(),
  ).toBe('2026-12-14T02:00:00.000Z');
  // 23:30 PKT on the 13th is 18:30Z; a 00:30 PKT schedule fires on the 14th PKT = 19:30Z on the 13th
  expect(
    nextRunAt({ frequency: 'daily', hour: 0 }, new Date('2026-12-13T18:30:00Z')).toISOString(),
  ).toBe('2026-12-13T19:00:00.000Z');
  // weekly on Monday (1): 2026-12-13 is a Sunday
  expect(
    nextRunAt(
      { frequency: 'weekly', weekday: 1, hour: 7 },
      new Date('2026-12-13T12:00:00Z'),
    ).toISOString(),
  ).toBe('2026-12-14T02:00:00.000Z');
  // monthly on the 28th; after the 28th it is next month, across a year end
  expect(
    nextRunAt(
      { frequency: 'monthly', dayOfMonth: 28, hour: 7 },
      new Date('2026-12-28T03:00:00Z'),
    ).toISOString(),
  ).toBe('2027-01-28T02:00:00.000Z');
  // leap year: monthly on 28 in Feb 2028 still fires
  expect(
    nextRunAt(
      { frequency: 'monthly', dayOfMonth: 28, hour: 7 },
      new Date('2028-02-10T00:00:00Z'),
    ).toISOString(),
  ).toBe('2028-02-28T02:00:00.000Z');
});
