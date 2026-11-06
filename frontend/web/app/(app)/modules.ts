import type { IconName } from '../icons';

// Planned modules (docs/roadmap.md). Shown, never linked, until their routes exist.
export const MODULES: {
  name: string;
  icon: IconName;
  blurb: string;
  hue: string;
  /** Set once the module exists; shown as a link only to holders of `perm`. */
  href?: string;
  perm?: string;
  /** Also open to students and guardians (their own data). */
  family?: boolean;
}[] = [
  {
    name: 'Students',
    icon: 'students',
    blurb: 'Profiles, guardians and records',
    hue: 'teal',
    href: '/students',
    perm: 'people:read',
  },
  {
    name: 'Staff',
    icon: 'staff',
    blurb: 'Teachers and their accounts',
    hue: 'red',
    href: '/staff',
    perm: 'people:read',
  },
  {
    name: 'Courses',
    icon: 'courses',
    blurb: 'Lessons, materials and class timetables',
    hue: 'blue',
    href: '/courses',
    perm: 'courses:read',
    family: true,
  },
  {
    name: 'Assessments',
    icon: 'assessments',
    blurb: 'Assignments, quizzes and results',
    hue: 'orange',
    href: '/assessments',
    perm: 'assessments:read',
    family: true,
  },
  {
    name: 'Attendance',
    icon: 'attendance',
    blurb: 'Daily and subject-wise attendance',
    hue: 'green',
    href: '/attendance',
    perm: 'attendance:read',
    family: true,
  },
  {
    name: 'Fees',
    icon: 'fees',
    blurb: 'Vouchers, receipts and balances',
    hue: 'yellow',
    href: '/fees',
    perm: 'fees:read',
    family: true,
  },
];

/** A module is a link for people who hold its permission, or (if it has family views) for families. */
export function canOpen(
  m: (typeof MODULES)[number],
  permissions: string[],
  roles: string[],
): boolean {
  if (!m.href) return false;
  if (m.perm && permissions.includes(m.perm)) return true;
  return Boolean(m.family && roles.some((r) => r === 'student' || r === 'guardian'));
}
