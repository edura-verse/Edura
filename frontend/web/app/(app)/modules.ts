import type { IconName } from '../icons';

// Planned modules (docs/roadmap.md). Shown, never linked, until their routes exist.
export const MODULES: { name: string; icon: IconName; blurb: string; hue: string }[] = [
  {
    name: 'Courses',
    icon: 'courses',
    blurb: 'Lessons, materials and class timetables',
    hue: 'blue',
  },
  {
    name: 'Assessments',
    icon: 'assessments',
    blurb: 'Assignments, quizzes and your results',
    hue: 'orange',
  },
  {
    name: 'Attendance',
    icon: 'attendance',
    blurb: 'Daily and subject-wise attendance',
    hue: 'green',
  },
  { name: 'Fees', icon: 'fees', blurb: 'Vouchers, receipts and balances', hue: 'yellow' },
  { name: 'Students', icon: 'students', blurb: 'Profiles, guardians and records', hue: 'teal' },
  { name: 'Staff', icon: 'staff', blurb: 'Teachers, roles and assignments', hue: 'red' },
];
