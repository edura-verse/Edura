import { expect, it } from 'vitest';
import { pctBig } from '../../../platform/money/pct.js';
import { type CampusFacts, METRICS, sumFacts } from './org-metrics.js';
import { rateBps } from './rates.js';

it('rateBps rounds half away from zero and guards a zero whole', () => {
  expect(rateBps(1, 3)).toBe(3333);
  expect(rateBps(2, 3)).toBe(6667);
  expect(rateBps(1, 8)).toBe(1250);
  expect(rateBps(1, 16)).toBe(625);
  expect(rateBps(1, 32)).toBe(313); // 312.5 -> 313
  expect(rateBps(5, 0)).toBeNull();
  expect(rateBps(0, 10)).toBe(0);
  expect(rateBps(-1, 32)).toBe(-313);
  expect(rateBps(9_000_000_000_000n, 9_000_000_000_001n)).toBe(10000);
});

it('royalty rounding (platform pctBig): odd paisa, 33.33 percent and values past int4', () => {
  expect(Number(pctBig(BigInt(1001), 5000))).toBe(501); // 500.5 -> 501
  expect(Number(pctBig(BigInt(1), 5000))).toBe(1); // .5 -> 1
  expect(Number(pctBig(BigInt(10000), 3333))).toBe(3333);
  expect(Number(pctBig(BigInt(1), 3333))).toBe(0);
  expect(Number(pctBig(BigInt(2_147_483_647n * 10n), 1000))).toBe(2_147_483_647);
  expect(Number(pctBig(BigInt(-1001), 5000))).toBe(-501);
  expect(Number(pctBig(BigInt(0), 10000))).toBe(0);
  expect(Number(pctBig(BigInt(12345), 10000))).toBe(12345);
});

const base = sumFacts([]);
it('metrics are worked out from totals, not averaged', () => {
  const a: CampusFacts = {
    ...base,
    present: 90,
    late: 5,
    absent: 5,
    leave: 7,
    students: 30,
    teachers: 2,
    capacity: 40,
    collectedMinor: 300,
    outstandingMinor: 100,
    marks: 150,
    maxMarks: 200,
    passed: 3,
    resultEntries: 4,
  };
  const b: CampusFacts = {
    ...base,
    present: 10,
    absent: 90,
    students: 10,
    teachers: 0,
    capacity: 0,
  };
  const m = (k: string, f: CampusFacts) => METRICS.find((x) => x.key === k)?.value(f);
  expect(m('student_attendance', a)).toBe(9500);
  expect(m('students_per_teacher', a)).toBe(1500);
  expect(m('students_per_teacher', b)).toBeNull();
  expect(m('seat_use', a)).toBe(7500);
  expect(m('seat_use', b)).toBeNull();
  expect(m('collection_rate', a)).toBe(7500);
  expect(m('average_result', a)).toBe(7500);
  expect(m('pass_rate', a)).toBe(7500);
  const t = sumFacts([a, b]);
  expect(t.students).toBe(40);
  expect(m('student_attendance', t)).toBe(5250); // 105 of 200 marked days, not the mean of 95% and 10%
});
