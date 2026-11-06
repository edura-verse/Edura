import type { IconName } from '../icons';

// The four sign-in doors. A door only changes the wording: the backend decides access from the
// account's own role, so picking the wrong door never grants or removes anything.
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
    hint: 'Use the email and password your school administrator gave you.',
  },
  {
    slug: 'student',
    label: 'Students',
    icon: 'cap',
    blurb: 'Your courses, results and fees',
    hue: 'green',
    hint: 'Use the school code, username and password your school gave you.',
  },
  {
    slug: 'guardian',
    label: 'Guardians',
    icon: 'students',
    blurb: "Your child's attendance, results and fees",
    hue: 'orange',
    hint: 'Use the email and password your child’s school gave you.',
  },
  {
    slug: 'administrator',
    label: 'Administrators',
    icon: 'building',
    blurb: 'Set up your school and manage its people',
    hue: 'red',
    hint: 'Use the email and password you registered with.',
  },
];

export const findRole = (slug: string) => ROLES.find((r) => r.slug === slug);
