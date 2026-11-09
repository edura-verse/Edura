import { strictEqual } from 'node:assert';

// Student pricing (subscription-model.md §1 and §4A): PKR 20 enrolment, plus the monthly PKR 30
// prorated by day for the rest of the month, counting the day itself.
// ponytail: fixed constants; move to an effective-dated price table when prices first change.
export const ENROLLMENT_MINOR = 2000;
export const MONTHLY_MINOR = 3000;

/** Today in Pakistan, YYYY-MM-DD. */
export const todayPk = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(now);

/** What one student costs when ordered on `on` (YYYY-MM-DD), in paisa. */
export function perStudentMinor(enrollment: number, monthly: number, on: string): number {
  const [y, m, d] = on.split('-').map(Number) as [number, number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return enrollment + Math.round((monthly * (days - d + 1)) / days);
}

// Self-check: `corepack pnpm exec tsx src/modules/quotes/application/pricing.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  strictEqual(perStudentMinor(2000, 3000, '2026-11-01'), 5000); // full month: PKR 50
  strictEqual(perStudentMinor(2000, 3000, '2026-11-15'), 3600); // 16 of 30 days: PKR 36
  strictEqual(perStudentMinor(2000, 3000, '2026-11-30'), 2100); // last day: PKR 21
  strictEqual(perStudentMinor(2000, 3000, '2026-02-28'), 2107); // 1 of 28 days, rounded
  strictEqual(todayPk(new Date('2026-11-09T20:30:00Z')), '2026-11-10'); // 01:30 in Karachi
  console.log('pricing ok');
}
