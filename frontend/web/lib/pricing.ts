// What one student costs today, for the Student Store's estimate. The backend's
// modules/quotes/application/pricing.ts is the source of truth; keep the two in step.
const ENROLLMENT_MINOR = 2000;
const MONTHLY_MINOR = 3000;

export function perStudentToday(now = new Date()): number {
  const on = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(now);
  const [y, m, d] = on.split('-').map(Number) as [number, number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return ENROLLMENT_MINOR + Math.round((MONTHLY_MINOR * (days - d + 1)) / days);
}
