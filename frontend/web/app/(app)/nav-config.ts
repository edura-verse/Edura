// The eight primary modules and their dropdown pages. An entry is listed only once its page exists.
export interface NavItem {
  label: string;
  href: string;
  /** Shown to holders of this permission. */
  perm?: string;
  /** Also shown to students and guardians (their own data). */
  family?: boolean;
  /** Shown to every signed-in person. */
  everyone?: boolean;
  /** Students only (not guardians): things a student does for themselves, like taking a quiz. */
  student?: boolean;
  /** Guardians only: their children's progress. */
  guardian?: boolean;
}
export interface NavGroup {
  label: string;
  href?: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  { label: 'Dashboard', href: '/dashboard', items: [] },
  {
    label: 'Academics',
    items: [
      { label: 'Classes & Year Groups', href: '/academics/classes', perm: 'academics:read' },
      // Managers only: for a teacher it is a read-only list they have no use for.
      { label: 'Subjects', href: '/academics/subjects', perm: 'academics:manage' },
      { label: 'Academic Periods', href: '/academics/periods', perm: 'academics:read' },
      { label: 'Calendar', href: '/academics/calendar', everyone: true },
      { label: 'Timetables', href: '/academics/timetable', perm: 'academics:read', family: true },
      { label: 'Promotions', href: '/academics/promotions', perm: 'academics:manage' },
      { label: 'Attendance', href: '/academics/attendance', perm: 'attendance:read', family: true },
      { label: 'Homework', href: '/academics/homework', perm: 'homework:manage', family: true },
      { label: 'Library', href: '/academics/library', perm: 'library:read' },
      { label: 'Courses', href: '/courses', perm: 'courses:read', family: true },
      { label: 'Pathways', href: '/pathways', perm: 'assessments:read' },
      { label: 'Early Literacy', href: '/literacy', perm: 'assessments:read', student: true },
      { label: 'Discussions', href: '/discussions', perm: 'assessments:read', student: true },
    ],
  },
  {
    label: 'Results',
    items: [
      { label: 'Results', href: '/results/exams', perm: 'results:read' },
      { label: 'My Results', href: '/results/my', family: true },
      { label: 'My Learning', href: '/learn', student: true },
      { label: 'My Quizzes', href: '/quizzes', student: true },
      { label: 'Revision', href: '/learn/revise', student: true },
      { label: 'My Pathways', href: '/learn/pathways', student: true },
      { label: 'Leaderboard', href: '/learn/leaderboard', student: true },
      { label: 'Learning Analytics', href: '/learning', perm: 'assessments:read' },
      { label: 'Child Progress', href: '/family', guardian: true },
      { label: 'Gradebook', href: '/results/gradebook', perm: 'results:read' },
      { label: 'Teacher Remarks', href: '/results/remarks', perm: 'results:read' },
      { label: 'Aptitude Ratings', href: '/results/aptitude', perm: 'results:read' },
      { label: 'Comment Bank', href: '/results/comments', perm: 'results:read' },
      { label: 'Report Settings', href: '/results/settings', perm: 'results:read' },
      {
        label: 'Assignments & Quizzes',
        href: '/assessments',
        perm: 'assessments:read',
        family: true,
      },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Students', href: '/students', perm: 'people:read' },
      { label: 'Alumni', href: '/people/alumni', perm: 'people:read' },
      { label: 'Messages', href: '/messages', everyone: true },
      { label: 'Review Chats', href: '/messages/review', perm: 'settings:manage' },
      { label: 'Student Store', href: '/store', perm: 'people:manage' },
      { label: 'Quotes', href: '/quotes', perm: 'people:manage' },
      { label: 'Staff', href: '/staff', perm: 'people:read' },
      { label: 'Staff Attendance', href: '/people/staff-attendance', perm: 'people:read' },
      { label: 'Users & Roles', href: '/people/users', perm: 'members:read' },
      { label: 'Roles & Permissions', href: '/people/roles', perm: 'roles:read' },
      { label: 'Archived Accounts', href: '/people/archived', perm: 'people:manage' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { label: 'Fees', href: '/fees', perm: 'fees:read', family: true },
      { label: 'Fee Structures', href: '/finance/structures', perm: 'finance:read' },
      { label: 'Fee Adjustments', href: '/finance/adjustments', perm: 'finance:read' },
      { label: 'Fee Collectors', href: '/finance/collectors', perm: 'finance:read' },
      { label: 'Financial Overview', href: '/finance/overview', perm: 'finance:read' },
      { label: 'Income & Expenses', href: '/finance/ledger', perm: 'finance:read' },
    ],
  },
  {
    label: 'Admin',
    items: [
      { label: 'Settings', href: '/admin/settings', perm: 'settings:read' },
      { label: 'Campuses', href: '/admin/campuses', perm: 'campuses:manage' },
      { label: 'Subscription', href: '/admin/subscription', perm: 'settings:read' },
      { label: 'Incidents', href: '/admin/incidents', perm: 'incidents:report' },
      { label: 'Audit Log', href: '/admin/audit', perm: 'audit:read' },
    ],
  },
];

export function visible(items: NavItem[], permissions: string[], roles: string[]): NavItem[] {
  const family = roles.some((r) => r === 'student' || r === 'guardian');
  const student = roles.includes('student');
  const guardian = roles.includes('guardian');
  return items.filter(
    (i) =>
      i.everyone ||
      (i.perm && permissions.includes(i.perm)) ||
      (i.family && family) ||
      (i.student && student) ||
      (i.guardian && guardian),
  );
}
