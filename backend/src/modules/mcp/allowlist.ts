// Edura MCP data tools (spec 2026-11-30 §7). Each entry is ONE existing GET route (paths relative to
// /v1). Who may use it, the plan feature and the data are all decided by that route, exactly as for
// the screen that calls it. RouteMap refuses to boot if a path here is not a real GET route.

export interface RouteTool {
  name: string;
  description: string;
  path: string;
  /** Path params (":name" in path): name -> description. Always required. */
  params?: Record<string, string>;
  /** Query params the route reads: name -> description. */
  query?: Record<string, string>;
  /** Query params the route refuses to work without. */
  required?: string[];
  /** Matching Edura screen, for "Open in Edura". */
  screen?: string;
  /**
   * Offered only to people holding one of these roles. Listing only: the route still decides who
   * may use it, so this can never grant anything; it keeps other people's tools out of the list.
   */
  roles?: string[];
}

const DATE = 'Date as YYYY-MM-DD';
const ID = (what: string) => `Id of the ${what}`;

export const ROUTE_TOOLS: RouteTool[] = [
  // Everyone: own records (parents see their children's).
  {
    name: 'my_dashboard',
    path: '/dashboard',
    screen: '/dashboard',
    description: 'Your Edura home page summary.',
  },
  {
    name: 'my_timetable',
    path: '/me/timetable',
    description: "Your (or your children's) weekly timetable.",
  },
  {
    name: 'my_attendance',
    path: '/me/attendance',
    description: "Your (or your children's) attendance per course.",
  },
  {
    name: 'my_class_attendance',
    path: '/me/class-attendance',
    description: "Your (or your children's) daily class attendance.",
  },
  {
    name: 'my_results',
    path: '/me/results',
    description: "Your (or your children's) published marks.",
  },
  {
    name: 'my_exam_results',
    path: '/me/exam-results',
    description: "Your (or your children's) exam results and report cards.",
  },
  {
    name: 'my_fees',
    path: '/me/fees',
    description: "Your (or your children's) fees: what is due and when.",
  },
  { name: 'my_courses', path: '/me/courses', description: 'Courses you (or your children) study.' },
  {
    name: 'my_children',
    path: '/me/students',
    roles: ['guardian'],
    description: 'Parents: your children here.',
  },
  {
    name: 'my_homework',
    path: '/homework/mine',
    description: "Your (or your children's) homework.",
  },
  {
    name: 'my_quizzes',
    path: '/quizzes/mine',
    roles: ['student'],
    description: 'Students: quizzes open to you.',
  },
  {
    name: 'my_learning',
    path: '/learning/me',
    roles: ['student'],
    description: 'Students: your learning progress, streak and badges.',
  },
  {
    name: 'notifications',
    path: '/communications/notifications',
    description: 'Your notifications.',
  },
  {
    name: 'calendar',
    path: '/calendar',
    query: { from: DATE, to: DATE, category: 'Event category' },
    description: 'Academic calendar: holidays, exams and events.',
  },
  {
    name: 'message_threads',
    path: '/messages/threads',
    screen: '/messages',
    description: 'Your message conversations (Inbox).',
  },
  // Not message_thread: opening a conversation marks it read (a write), so it stays out.
  // Staff: what their permissions show on the matching screens.
  {
    name: 'list_students',
    path: '/people/students',
    query: { archived: '"true" for students who left' },
    screen: '/students',
    description: 'Staff: students of the institute.',
  },
  {
    name: 'list_staff',
    path: '/people/staff',
    query: { archived: '"true" for staff who left' },
    screen: '/staff',
    description: 'Staff: teachers and staff of the institute.',
  },
  {
    name: 'class_detail',
    path: '/academics/classes/:id',
    params: { id: ID('class') },
    description: 'Staff: one class with its students.',
  },
  {
    name: 'attendance_summary',
    path: '/attendance/summary',
    query: { courseId: ID('course') },
    required: ['courseId'],
    description: 'Teachers: attendance summary of one course.',
  },
  {
    name: 'class_attendance_report',
    path: '/class-attendance/report',
    query: { classId: ID('class'), from: DATE, to: DATE },
    required: ['classId', 'from', 'to'],
    description: 'Staff: daily attendance of one class between two dates.',
  },
  {
    name: 'staff_attendance',
    path: '/staff-attendance',
    query: { month: 'Month as YYYY-MM' },
    required: ['month'],
    description: 'Admins: staff attendance for one month.',
  },
  { name: 'exams', path: '/results/exams', description: 'Staff: exams and their status.' },
  {
    name: 'gradebook',
    path: '/results/gradebook',
    query: { classId: ID('class') },
    required: ['classId'],
    description: 'Staff: gradebook of one class.',
  },
  {
    name: 'broadsheet',
    path: '/results/exams/:id/broadsheet',
    params: { id: ID('exam') },
    description: 'Staff: all marks of one exam.',
  },
  {
    name: 'report_card',
    path: '/results/exams/:id/report-card/:studentUserId',
    params: { id: ID('exam'), studentUserId: 'User id of the student' },
    description: "Staff: one student's report card.",
  },
  { name: 'courses', path: '/courses', screen: '/courses', description: 'Staff: courses.' },
  {
    name: 'fee_vouchers',
    path: '/fees/vouchers',
    screen: '/fees',
    description: 'Staff: fee vouchers.',
  },
  {
    name: 'finance_overview',
    path: '/finance/overview',
    screen: '/finance',
    description: 'Finance staff: collections and spending overview.',
  },
  {
    name: 'finance_ledger',
    path: '/finance/ledger',
    query: { from: DATE, to: DATE, kind: '"income" or "expense"' },
    description: 'Finance staff: ledger entries.',
  },
  {
    name: 'library_loans',
    path: '/library/loans',
    query: { open: '"true" for books not yet returned', borrowerUserId: 'User id of the borrower' },
    description: 'Library: books lent out.',
  },
  { name: 'incidents', path: '/incidents', description: 'Incidents reported.' },
  { name: 'requisitions', path: '/requisitions', description: 'Requisitions (purchase requests).' },
  { name: 'members', path: '/members', description: 'Admins: users and their roles.' },
  { name: 'campuses', path: '/campuses', description: 'Campuses of the institute.' },
  {
    name: 'organization',
    path: '/org',
    description: 'Organization owners: the institutes of the organization.',
  },
  { name: 'alumni', path: '/promotions/alumni', description: 'Staff: graduated students.' },
  {
    name: 'learning_analytics',
    path: '/learning/analytics/overview',
    description: 'Teachers: learning analytics overview.',
  },
];

/** Never exposed to an AI app (spec §7): exports, files, live streams, sign-in data, private notes, answer keys. */
export const FORBIDDEN: RegExp[] = [
  /export/,
  /^\/files\//,
  /\/stream$/,
  /^\/auth\//,
  /\/logins$/,
  /^\/student-tools\//,
  /^\/quizzes\/(bank|attempts|by-assessment)/,
];
