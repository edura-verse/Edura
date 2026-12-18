import type { IconName } from './icons';

// Public-site copy for what Edura does. Every line here describes a screen that exists today;
// add a line only when the feature ships.

/** The four headline capabilities, each with a short "how to use it" walk-through. */
export const PILLARS: {
  id: string;
  name: string;
  icon: IconName;
  hue: string;
  blurb: string;
  points: string[];
  steps: string[];
}[] = [
  {
    id: 'campuses',
    name: 'Multi-campus',
    icon: 'building',
    hue: 'teal',
    blurb:
      'Run every branch under one organization. Each campus keeps its own students, classes, timetable and fees.',
    points: [
      'One sign-in for the whole organization',
      'A vice administrator runs one campus and sees nothing outside it',
      'Step out to the whole organization to compare campuses',
    ],
    steps: [
      'Open Admin → Campuses and add a campus with a name and a short code.',
      'Add a vice administrator for that campus; they get their own sign-in.',
      'Use the campus switch in the top bar to work in a campus, or pick "Whole organization".',
      'Students, classes and fees you create are saved to the campus you are working in.',
    ],
  },
  {
    id: 'roles',
    name: 'Custom roles',
    icon: 'key',
    hue: 'blue',
    blurb:
      'Build roles from individual permissions, such as an accountant who records fees but cannot see marks.',
    points: [
      'Ready-made roles: owner, campus administrator, teacher, student, guardian',
      'Make your own from a checklist of permissions',
      'Enforced on the server for every request, not just hidden buttons',
    ],
    steps: [
      'Open People → Roles & Permissions and create a role, e.g. "Accountant".',
      'Tick the permissions it needs, for example fees and finance, and save.',
      'Open People → Users & Roles and give the role to a staff member.',
      'Their menu shows only what the role allows, and the server refuses everything else.',
    ],
  },
  {
    id: 'control',
    name: 'Full organization control',
    icon: 'settings',
    hue: 'orange',
    blurb:
      'Your organization profile, academic years, staff, accounts and an audit trail nobody can edit, all in one place.',
    points: [
      'Organization profile, academic years and terms under your control',
      'Archive and restore accounts without losing history',
      'A read-only audit log of who did what, and when',
    ],
    steps: [
      'Fill in Admin → Settings: organization name, address and locale.',
      'Create academic years and terms in Academics → Academic Periods and mark one current.',
      'Turn on two-step verification from your account menu (owners must).',
      'Review Admin → Audit Log at any time; entries cannot be changed or deleted.',
    ],
  },
  {
    id: 'finance',
    name: 'Complete financial picture',
    icon: 'fees',
    hue: 'yellow',
    blurb:
      'Fee structures, vouchers, payments, scholarships and late fees, plus the organization’s own income and expenses.',
    points: [
      'Monthly, annual, admission, exam and transport charges',
      'Every discount, waiver and late fee recorded with a reason',
      'Fees collected, outstanding and spent, on one overview',
    ],
    steps: [
      'Set charges in Finance → Fee Structures for a class, one student or everyone.',
      'Generate vouchers for the period; families see them under Fees.',
      'Record each payment; it is appended, never overwritten. Fee Collectors shows who collected what.',
      'Add the organization’s own income and expenses in Income & Expenses and read the Financial Overview.',
    ],
  },
];

/** Every module, grouped the way the app menu groups them. */
export const FEATURE_GROUPS: {
  title: string;
  icon: IconName;
  hue: string;
  items: { name: string; text: string }[];
}[] = [
  {
    title: 'Academics',
    icon: 'book',
    hue: 'blue',
    items: [
      { name: 'Classes & year groups', text: 'Sections and classes for each academic year' },
      { name: 'Courses', text: 'What each class studies and who teaches it' },
      { name: 'Timetables', text: 'Periods, rooms and a weekly grid per class' },
      { name: 'Calendar', text: 'Holidays, exams and events for everyone' },
      { name: 'Homework', text: 'Set, submit and check homework' },
      { name: 'Library', text: 'Catalogue, lending, returns and fines' },
      { name: 'Promotions', text: 'Move students into next year’s classes' },
    ],
  },
  {
    title: 'Attendance',
    icon: 'attendance',
    hue: 'green',
    items: [
      { name: 'Class attendance', text: 'Present, late or absent in a few taps' },
      {
        name: 'Staff attendance',
        text: 'Face and location check-in, lateness and monthly summaries',
      },
      { name: 'Phone alerts', text: 'Class teachers hear when phones are used in class hours' },
      { name: 'Family view', text: 'Guardians see each child’s record' },
    ],
  },
  {
    title: 'Results',
    icon: 'chart',
    hue: 'orange',
    items: [
      { name: 'Exams & marks', text: 'Teachers enter, review, then publish' },
      { name: 'Gradebook', text: 'Every student’s grade in every exam' },
      { name: 'Report cards', text: 'Remarks, aptitude ratings and a comment bank' },
      { name: 'Assignments & quizzes', text: 'Set work online and mark it' },
    ],
  },
  {
    title: 'People',
    icon: 'students',
    hue: 'teal',
    items: [
      { name: 'Students', text: 'Profiles, class, roll no. and guardians' },
      { name: 'Staff', text: 'Teachers and office staff, free of charge' },
      { name: 'Roles & permissions', text: 'Ready-made or your own' },
      { name: 'Archived accounts', text: 'Leavers kept, never deleted' },
    ],
  },
  {
    title: 'Finance',
    icon: 'fees',
    hue: 'yellow',
    items: [
      { name: 'Fee vouchers', text: 'Generated from your fee structures' },
      { name: 'Adjustments', text: 'Scholarships, discounts and late fees' },
      { name: 'Collectors', text: 'Who recorded which payment' },
      { name: 'Income & expenses', text: 'The organization’s own books' },
    ],
  },
  {
    title: 'Administration',
    icon: 'shield',
    hue: 'red',
    items: [
      { name: 'Campuses', text: 'Branches with their own administrators' },
      { name: 'Audit log', text: 'Read-only record of every change' },
      { name: 'Incidents', text: 'Report and follow up incidents' },
      { name: 'Rahbar', text: 'Your guide in English, Roman Urdu and Urdu' },
    ],
  },
];
