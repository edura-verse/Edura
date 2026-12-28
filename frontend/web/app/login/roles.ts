import type { IconName } from '../icons';

// The five sign-in doors. The slug is sent with the sign-in, and the backend only admits accounts
// whose role fits that door. It never grants anything: access still comes from the account's roles.
export const ROLES: {
  slug: string;
  label: string;
  icon: IconName;
  blurb: string;
  hue: string;
  hint: string;
}[] = [
  {
    slug: 'teacher',
    label: 'Teachers',
    icon: 'teacher',
    blurb: 'Classes, attendance, assignments and marks',
    hue: 'blue',
    hint: 'Use your email or username, and the password your administrator gave you.',
  },
  {
    slug: 'student',
    label: 'Students',
    icon: 'cap',
    blurb: 'Your courses, results and fees',
    hue: 'green',
    hint: 'Use the organization code, username and password your organization gave you.',
  },
  {
    slug: 'guardian',
    label: 'Guardians',
    icon: 'students',
    blurb: "Your child's attendance, results and fees",
    hue: 'orange',
    hint: 'Use the email, or the organization code and username, and the password your child’s organization gave you.',
  },
  {
    slug: 'administrator',
    label: 'Administrators',
    icon: 'building',
    blurb: 'Run your organization or campus day to day',
    hue: 'red',
    hint: 'Use your email or username, and the password the Owner gave you.',
  },
  {
    slug: 'owner',
    label: 'Super Admin or Owner',
    icon: 'shield',
    blurb: 'Own the organization: campuses, administrators and plan',
    hue: 'teal',
    hint: 'Use the email and password you registered the organization with.',
  },
];

export const findRole = (slug: string) => ROLES.find((r) => r.slug === slug);
