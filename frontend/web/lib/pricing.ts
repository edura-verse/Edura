// What one student costs today, for the Student Store's estimate. The backend's
// modules/quotes/application/pricing.ts is the source of truth; keep the two in step.
const ENROLLMENT_MINOR = 2000;
const MONTHLY_MINOR = 3000;

/** Today's price per student, split into the enrolment fee and this month's share. */
export function priceToday(now = new Date()) {
  const on = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(now);
  const [y, m, d] = on.split('-').map(Number) as [number, number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthShare = Math.round((MONTHLY_MINOR * (days - d + 1)) / days);
  const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  });
  return {
    perStudentMinor: ENROLLMENT_MINOR + monthShare,
    enrollmentMinor: ENROLLMENT_MINOR,
    monthShareMinor: monthShare,
    daysLeft: days - d + 1,
    month,
  };
}
