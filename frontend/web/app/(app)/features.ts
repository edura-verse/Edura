// GENERATED from docs/user-guide/build.py (LINKS) by docs/user-guide/export-assistant.py. Do not
// edit by hand. The search box lists a feature only when its page is in the person's menu and they
// hold `perm` / have `role` (the same gates Rahbar uses).
export interface Feature {
  title: string;
  /** How to get there through the menus, as the user guide says it. */
  path: string;
  href: string;
  perm?: string;
  role?: 'student' | 'guardian' | 'staff';
  /** The guide's first sentence about it, so searching what it does finds it too. */
  about: string;
}

export const FEATURES: Feature[] = [
  {
    title: 'First sign-in and changing your password',
    path: 'My Account → Change Password',
    href: '/account/password',
    about: 'New staff, students and guardians receive a temporary password from the institute.',
  },
  {
    title: 'Two-step verification',
    path: 'My Account → Security',
    href: '/security',
    about: 'Adds a second check at sign-in: a 6-digit code from an app on your phone.',
  },
  {
    title: 'Your account page',
    path: 'My Account → My Account (or your name, top right)',
    href: '/account',
    about: 'Shows your profile, your roles, your recent sign-ins and your security settings.',
  },
  {
    title: 'Connect an AI app to Edura',
    path: 'My Account → Connected AI Apps',
    href: '/account/ai-apps',
    about:
      'Ask an AI app such as Claude, VS Code (GitHub Copilot), Cursor or LM Studio about your Edura data in your own words, for example "What is my attendance this month?" or "Which fees are still due?".',
  },
  {
    title: 'Sounds',
    path: 'My Account → My Account → Sounds (mobile app: Profile → Settings → Sounds)',
    href: '/account',
    about:
      'Edura plays a few short, soft sounds: a click when you switch something on or off, a ping for a new notification or message, and right, wrong and level-cleared sounds in Play & Learn games.',
  },
  {
    title: 'Cookies and the cookie notice',
    path: 'A notice at the bottom of the page on your first visit; afterwards Cookies in the page footer, or Edura website → How it works → Cookies',
    href: '/how-it-works#cookies',
    about:
      'Edura only uses the small cookies it needs to work: to keep you signed in, to remember which page you have open, the free-trial band you hid, and that you have seen the cookie notice.',
  },
  {
    title: 'Dashboard',
    path: 'Overview in the left menu',
    href: '/dashboard',
    about: "Your home page, headed with your organization and today's date.",
  },
  {
    title: 'Organization settings',
    path: 'Admin → Settings',
    href: '/admin/settings',
    perm: 'settings:read',
    about: "Your organization's basic details and rules that the rest of Edura uses.",
  },
  {
    title: "Branding and your organization's web address",
    path: 'Admin → Settings → Branding',
    href: '/admin/settings/branding',
    perm: 'settings:read',
    about:
      "Chooses how your organization looks to everyone: its name, logo and colour, and its own web address, https://<organization code>.<Edura's domain>, for example beacon.edura.com.",
  },
  {
    title: 'Campuses and campus administrators',
    path: 'Admin → Campuses',
    href: '/admin/campuses',
    perm: 'campuses:manage',
    about: 'Lets one organization run several branches.',
  },
  {
    title: 'Upgrade or change your plan',
    path: 'Finance → Upgrade Plan',
    href: '/admin/subscription',
    perm: 'settings:read',
    about:
      "Shows your current plan, trial days left, how many students and teachers you have against your plan's limits, the estimated monthly charge and the history of plan changes, with the three plans side by side: Basic (PKR 30 per student a month + PKR 20 one-time enrolment, up to 180 students and 15 teachers, one campus), Standard (PKR 40 + PKR 20, up to 450 students and 35 teachers, adds finance, payroll, HR records, exit and appraisals, gradebook and remarks, staff attendance with face check-in, phone alerts, custom roles, library, incidents, requisitions, Admissions, the Communications hub (audiences, templates, scheduled campaigns, email, WhatsApp and SMS with delivery reports), the Timetable Generator and one sub-campus) and Enterprise (PKR 50 + PKR 25, any number of students and up to 150 teachers, adds the learning platform, Play & Learn, Live Meetings, inventory and assets, the AI teacher tools, head-office reports and franchise billing, unlimited campuses, several institutes in one organization and Integrations: API keys and webhooks).",
  },
  {
    title: 'Enrol students and pay: Student Store and quotes',
    path: 'People → Student Store, People → Quotes',
    href: '/store',
    perm: 'people:manage',
    about: 'Edura is paid per student.',
  },
  {
    title: 'Audit log',
    path: 'Admin → Audit Log',
    href: '/admin/audit',
    perm: 'audit:read',
    about:
      'A permanent record of important actions, written as plain sentences: who did what, and when.',
  },
  {
    title: 'Organization: several schools, academies or colleges',
    path: 'Admin → Organization',
    href: '/admin/organization',
    perm: 'billing:manage',
    about: 'Groups several institutes (schools, academies, colleges) under one organization.',
  },
  {
    title: 'Where families pay: bank accounts and payment notes',
    path: 'Admin → Organization → Where families pay',
    href: '/admin/organization#payment',
    perm: 'billing:manage',
    about: 'Sets what fee vouchers say about paying.',
  },
  {
    title: 'Campus location, Wi-Fi and hours',
    path: 'Admin → Campuses',
    href: '/admin/campuses',
    perm: 'settings:manage',
    about:
      'Tells Edura where each campus is, which internet connections belong to the campus and when classes start and end.',
  },
  {
    title: 'Custom fields',
    path: 'Admin → Custom Fields',
    href: '/admin/custom-fields',
    perm: 'settings:manage',
    about:
      'Lets you add your own details to student and staff profiles, such as blood group, B-Form number or transport route.',
  },
  {
    title: 'Integrations: API keys',
    path: 'Admin → Integrations',
    href: '/admin/integrations#api-keys',
    perm: 'integrations:manage',
    about:
      "An API key lets your own software, such as an accounting system or your own website, read your organization's data from Edura.",
  },
  {
    title: 'Integrations: reading data with the API',
    path: 'Admin → Integrations → How to use a key',
    href: '/admin/integrations#how-to-use-a-key',
    perm: 'integrations:manage',
    about:
      "The read-only API is eight lists of your organization's records, returned as JSON: students, staff, classes, attendance, fee vouchers, payments, published exams and exam results.",
  },
  {
    title: 'Integrations: webhooks',
    path: 'Admin → Integrations',
    href: '/admin/integrations#webhooks',
    perm: 'integrations:manage',
    about:
      'A webhook tells your own software the moment something changes in Edura: Edura sends a signed message to a web address you choose.',
  },
  {
    title: 'Add teachers and staff',
    path: 'People → Staff → Add teacher',
    href: '/staff/new',
    perm: 'people:manage',
    about: 'Creates an account for a member of staff.',
  },
  {
    title: 'Add a student',
    path: 'People → Students',
    href: '/students/new',
    perm: 'people:manage',
    about: "Creates a student record, the student's sign-in and a linked guardian account.",
  },
  {
    title: 'Import many students or staff from a PDF or spreadsheet',
    path: 'People → Students → Import, export and bulk actions → Import students or staff',
    href: '/students/import',
    perm: 'people:manage',
    about:
      'Adds a whole list of students, or of staff, at once from the list you already have: an Excel (.xlsx), CSV or PDF file.',
  },
  {
    title: 'Export, bulk archive and restore',
    path: 'People → Students → Import, export and bulk actions',
    href: '/students/tools',
    perm: 'people:manage',
    about:
      'Downloads your student list as an Excel file, prints sign-in details for a whole class, and lets you archive or restore many students in one go (for example, a graduating class).',
  },
  {
    title: 'Student profile, family and notes',
    path: 'People → Students → click a student',
    href: '/students',
    perm: 'people:read',
    about:
      "One page with everything about a student: profile, class, guardians and emergency contact, your organization's own custom fields, family (brothers and sisters), private staff notes, letters, history and account actions.",
  },
  {
    title: 'Users and roles',
    path: 'People → Users & Roles',
    href: '/people/users',
    perm: 'members:read',
    about: 'Lists everyone who can sign in to your organization, with their roles and campuses.',
  },
  {
    title: 'Roles and permissions',
    path: 'People → Roles & Permissions',
    href: '/people/roles',
    perm: 'roles:read',
    about: 'A role is a named set of permissions (for example, "may record fee payments").',
  },
  {
    title: 'Staff attendance',
    path: 'People → Staff Attendance',
    href: '/people/staff-attendance',
    perm: 'people:read',
    about: 'Records when staff arrive and leave.',
  },
  {
    title: 'Archive and restore accounts',
    path: 'People → Archived Accounts',
    href: '/people/archived',
    perm: 'people:manage',
    about: 'When a student or staff member leaves, archive them instead of deleting them.',
  },
  {
    title: 'Alumni',
    path: 'People → Alumni',
    href: '/people/alumni',
    perm: 'people:read',
    about:
      'Students who finished the highest class, labelled "Class of" the academic year they finished.',
  },
  {
    title: 'Face check-in',
    path: 'People → Staff Attendance (or the check-in window)',
    href: '/people/staff-attendance',
    about: 'Staff check in with three quick photos and their location.',
  },
  {
    title: 'Letter templates',
    path: 'People → Letter Templates',
    href: '/people/letter-templates',
    perm: 'letters:manage',
    about:
      'Change the wording of the ready-made letters to suit your organization, or add your own for students or for staff.',
  },
  {
    title: 'HR dashboard',
    path: 'HR → HR Dashboard',
    href: '/hr',
    perm: 'hr:read',
    about:
      'One page that tells HR what needs attention: how many staff are active, on probation, serving notice or have left, who is on leave today, leave waiting for a decision, contracts ending in the next 60 days and open appraisal cycles, then a list of what is coming up.',
  },
  {
    title: 'Staff directory',
    path: 'HR → Staff Directory',
    href: '/hr/staff',
    perm: 'hr:read',
    about:
      'Every staff member in one list with their designation, department, employment status and reporting manager.',
  },
  {
    title: 'Leave types and balances',
    path: 'HR → Leave Types',
    href: '/hr/leave/types',
    perm: 'hr:manage',
    about:
      'Define the kinds of leave your organization gives, how many days each person gets a year, whether unused days carry into next year, whether a half day is allowed, and after how many days a supporting document (for example a medical certificate) is required.',
  },
  {
    title: 'My Leave',
    path: 'HR → My Leave',
    href: '/leave',
    role: 'staff',
    about:
      'Apply for leave, see how many days of each type you have left, and cancel leave you no longer need.',
  },
  {
    title: 'Leave applications',
    path: 'HR → Leave Applications',
    href: '/hr/leave',
    perm: 'leave:approve',
    about: 'The list of leave requests waiting for a decision at the campus you work in.',
  },
  {
    title: 'Leave calendar and reports',
    path: 'HR → Leave Calendar, HR → Leave Reports',
    href: '/hr/leave/calendar',
    perm: 'leave:approve',
    about:
      'See who is away on which day, and a report of leave taken in a period, by person and type.',
  },
  {
    title: 'Appraisal cycles',
    path: 'HR → Appraisal Cycles',
    href: '/hr/appraisals',
    perm: 'appraisals:manage',
    about:
      'Run a staff appraisal: HR defines a cycle with weighted criteria, opens it for chosen staff, every person rates themselves, their reviewer rates them, and Edura works out a score.',
  },
  {
    title: 'My Appraisals',
    path: 'HR → My Appraisals',
    href: '/appraisals',
    role: 'staff',
    about:
      "Rate yourself against each criterion of an open appraisal cycle, and, if you are someone's reviewer, review the people assigned to you.",
  },
  {
    title: 'My HR record',
    path: 'HR → My HR Record',
    href: '/hr/my',
    role: 'staff',
    about: 'Your own employment details and the documents HR holds for you, view only.',
  },
  {
    title: 'Contact changes',
    path: 'People → Contact Changes',
    href: '/contact-changes',
    perm: 'billing:manage',
    about: 'Where a person asks for a correction when the email or number typed for them is wrong.',
  },
  {
    title: 'Academic periods (sessions and terms)',
    path: 'Academics → Academic Periods',
    href: '/academics/periods',
    perm: 'academics:read',
    about: 'Defines your academic year (session) and its terms or semesters.',
  },
  {
    title: 'Sections, classes and rooms',
    path: 'Academics → Classes & Year Groups',
    href: '/academics/classes',
    perm: 'academics:read',
    about: 'Sections group your classes (for example Nursery, Primary, Secondary).',
  },
  {
    title: 'Put students into classes',
    path: 'Academics → Classes & Year Groups → open a class',
    href: '/academics/classes',
    perm: 'academics:read',
    about:
      'Adds students to a class with roll numbers, moves them between classes, or removes them.',
  },
  {
    title: 'Timetables',
    path: 'Academics → Timetables',
    href: '/academics/timetable',
    about: 'A weekly timetable for each class.',
  },
  {
    title: 'Scheduling setup (for the Timetable Generator)',
    path: 'Academics → Timetable Generator → Scheduling setup',
    href: '/academics/timetable/generator/setup',
    perm: 'academics:manage',
    about:
      'Tells the generator what it has to place: how many periods a week each subject needs in each class, the hours and limits of teachers, the type and size of rooms, and any lessons that must stay where they are.',
  },
  {
    title: 'Make a timetable automatically',
    path: 'Academics → Timetable Generator → Make a timetable',
    href: '/academics/timetable/generator/new',
    perm: 'academics:manage',
    about: 'Builds a clash-free timetable for the classes you choose in a few minutes.',
  },
  {
    title: 'Calendar',
    path: 'Academics → Calendar',
    href: '/academics/calendar',
    about: 'Holidays, exams, events and notices on one calendar.',
  },
  {
    title: 'Promotions',
    path: 'Academics → Promotions',
    href: '/academics/promotions',
    perm: 'academics:manage',
    about: 'Moves every student up one level (PG → Nursery → KG → Grade 1 ...',
  },
  {
    title: 'Library',
    path: 'Academics → Library',
    href: '/academics/library',
    perm: 'library:read',
    about:
      'A catalogue of your books, with how many copies you own, who has borrowed them and late fines.',
  },
  {
    title: 'Homework',
    path: 'Academics → Homework',
    href: '/academics/homework',
    about: 'Teachers set homework for a class.',
  },
  {
    title: 'Phones on campus',
    path: 'Academics → Phones on Campus',
    href: '/academics/phones',
    perm: 'attendance:mark',
    about: 'Shows students who used Edura on a phone or tablet during class hours.',
  },
  {
    title: 'Fee structures',
    path: 'Finance → Fee Structures',
    href: '/finance/structures',
    perm: 'finance:read',
    about:
      'The rules for what each student must pay: for a class, for one student or for everyone.',
  },
  {
    title: 'Generate fee vouchers',
    path: 'Finance → Create Vouchers',
    href: '/fees/new',
    perm: 'fees:manage',
    about:
      'Creates one fee voucher per student for a period (for example, the month of March), with a due date.',
  },
  {
    title: 'Extra charges on a voucher',
    path: 'Finance → Create Vouchers',
    href: '/fees/new',
    perm: 'fees:manage',
    about:
      "Adds named charges on top of a voucher's amount, such as air conditioning in summer, a trip or lab charges.",
  },
  {
    title: 'Record a payment and print a receipt',
    path: 'Finance → Collect Fee',
    href: '/finance/collect',
    perm: 'fees:manage',
    about: 'Every voucher has its own number, printed on all three copies.',
  },
  {
    title: 'Fee adjustments',
    path: 'Finance → Fee Adjustments',
    href: '/finance/adjustments',
    perm: 'finance:read',
    about:
      'Scholarships, discounts, waivers and extra charges on a voucher, each with a reason and the name of the person who approved it.',
  },
  {
    title: 'Late fees',
    path: 'Finance → Create Vouchers',
    href: '/fees/new',
    perm: 'fees:manage',
    about: 'Charges families who pay after the due date.',
  },
  {
    title: 'Fee reminders',
    path: 'Communication → Communications → Fee reminders',
    href: '/communications#fee-reminders',
    perm: 'comms:send',
    about: 'Sends an in-app reminder to families with overdue vouchers.',
  },
  {
    title: 'Fee collectors',
    path: 'Finance → Fee Collectors',
    href: '/finance/collectors',
    perm: 'finance:read',
    about: 'Shows how much each staff member collected, and by which payment method.',
  },
  {
    title: 'Income and expenses',
    path: 'Finance → Income & Expenses',
    href: '/finance/ledger',
    perm: 'finance:read',
    about:
      "The organization's own account book: money in (beyond fees) and money out (salaries, bills, supplies).",
  },
  {
    title: 'Financial overview',
    path: 'Finance → Financial Overview',
    href: '/finance/overview',
    perm: 'finance:read',
    about: 'Fees collected, fees still owed and money spent, on one screen.',
  },
  {
    title: 'Student fee record',
    path: 'Finance → Student Fee Record',
    href: '/finance/students',
    perm: 'fees:read',
    about:
      "One student's whole fee history: every voucher, what was paid and when, discounts and late fees, and what is still due.",
  },
  {
    title: 'Fee voucher PDF',
    path: 'Finance → Fees → open a voucher → Download PDF',
    href: '/fees',
    perm: 'fees:read',
    about:
      'A printable A4 (landscape) fee voucher with three copies side by side: Bank Copy, Accounts Copy and Student Copy.',
  },
  {
    title: 'Fee heads',
    path: 'Finance → Fee Heads',
    href: '/finance/heads',
    perm: 'fees:read',
    about: 'The kinds of fee your organization charges, such as Tuition, Transport or Admission.',
  },
  {
    title: 'Concessions and scholarships',
    path: 'Finance → Concessions & Scholarships',
    href: '/finance/concessions',
    perm: 'fees:read',
    about:
      'A reduction that applies by itself to every new voucher of a student, within its dates, such as a scholarship or a staff-child discount.',
  },
  {
    title: 'Refunds and large reductions (approvals)',
    path: 'Finance → Refunds & Approvals',
    href: '/finance/refunds',
    perm: 'finance:read',
    about:
      'Handing money back to a family, or a fee reduction above the approval limit, waits here until the right person approves it.',
  },
  {
    title: 'Collect from a student',
    path: 'Finance → Collect Fee → choose a student',
    href: '/finance/collect',
    perm: 'fees:manage',
    about:
      'Takes one payment from a family and applies it to several vouchers at once, oldest first, with one receipt.',
  },
  {
    title: 'Receipts',
    path: 'Fees → Receipts',
    href: '/fees/receipts',
    perm: 'fees:read',
    about: 'Every payment received, newest first, each with a number.',
  },
  {
    title: 'Defaulters',
    path: 'Finance → Defaulters',
    href: '/finance/defaulters',
    perm: 'finance:read',
    about:
      'The students with fees past their due date, with how long ago the oldest voucher was due and how much is overdue in total.',
  },
  {
    title: 'Finance reports',
    path: 'Finance → Finance Reports',
    href: '/finance/reports',
    perm: 'finance:read',
    about:
      'Money billed, collected, refunded and still owed, by class, by campus or by fee head, and a day book of every payment and refund on each day.',
  },
  {
    title: 'Bank reconciliation',
    path: 'Finance → Bank Reconciliation',
    href: '/finance/reconciliation',
    perm: 'finance:read',
    about: "Checks your recorded payments against the bank's statement.",
  },
  {
    title: 'Online payments',
    path: 'Finance → Online Payments',
    href: '/finance/gateway',
    perm: 'settings:manage',
    about: 'Lets families pay a voucher online.',
  },
  {
    title: 'Report settings and grading scale',
    path: 'Results → Report Settings',
    href: '/results/settings',
    perm: 'results:read',
    about: 'Sets the grade bands (for example A+ for 90% and above) used on report cards.',
  },
  {
    title: 'Create an exam and enter marks',
    path: 'Results → Results',
    href: '/results/exams',
    perm: 'results:read',
    about: 'An exam belongs to a class, session and term.',
  },
  {
    title: 'Write an exam paper',
    path: 'Results → Exam Papers',
    href: '/results/papers',
    perm: 'results:read',
    about: 'Teachers write the exam paper inside Edura instead of uploading a file.',
  },
  {
    title: 'Assign and review exam papers',
    path: 'Results → Results → open the exam; Results → Exam Papers',
    href: '/results/papers',
    perm: 'papers:review',
    about:
      "Choose which teacher writes each subject's paper, then approve the paper or send it back for changes.",
  },
  {
    title: 'Review, approve and publish',
    path: 'Results → Results → open the exam',
    href: '/results/exams',
    perm: 'results:read',
    about: 'Checks the marks before anyone outside the staff can see them.',
  },
  {
    title: 'Broadsheet and gradebook',
    path: 'Results → Results → Broadsheet, Results → Gradebook',
    href: '/results/gradebook',
    perm: 'results:read',
    about: "The broadsheet shows a whole class's results for one exam.",
  },
  {
    title: 'Report cards',
    path: 'Results → Results → open exam → student',
    href: '/results/exams',
    perm: 'results:read',
    about:
      'A printable report card per student per exam, with marks, grades, attendance, teacher remarks and skill ratings.',
  },
  {
    title: 'Teacher remarks and comment bank',
    path: 'Results → Teacher Remarks, Results → Comment Bank',
    href: '/results/remarks',
    perm: 'results:read',
    about: "Remarks are the teacher's comments on a report card.",
  },
  {
    title: 'Aptitude ratings',
    path: 'Results → Aptitude Ratings',
    href: '/results/aptitude',
    perm: 'results:read',
    about:
      'Ratings for skills and behaviour, such as neatness, punctuality or teamwork, shown on the report card.',
  },
  {
    title: 'Certificates',
    path: 'Results → Certificates',
    href: '/results/certificates',
    perm: 'results:read',
    about:
      'Give students a certificate for anything: merit, attendance, sports, a position in class, completion or taking part.',
  },
  {
    title: 'Certificate designs',
    path: 'Results → Certificate Designs',
    href: '/results/certificate-designs',
    perm: 'results:manage',
    about: "Use your organization's own certificate.",
  },
  {
    title: 'Class leaderboard',
    path: 'Results → Class Leaderboard',
    href: '/results/leaderboard',
    perm: 'results:read',
    about:
      'Ranks the students of a class on their whole record: exam marks, test marks, quiz marks, attendance, homework handed in and behaviour.',
  },
  {
    title: 'Schedule exams for many classes at once',
    path: 'Results → Schedule Exams',
    href: '/results/exams/schedule',
    perm: 'results:manage',
    about:
      'Draws up one date sheet for every grade and section that sits an exam, so you do not schedule class by class.',
  },
  {
    title: 'Mark class attendance',
    path: 'Academics → Attendance',
    href: '/academics/attendance',
    perm: 'attendance:read',
    about: 'Marks each student present, late or absent for the day.',
  },
  {
    title: 'Course attendance',
    path: 'Academics → Course Attendance, or Academics → Courses → open a course → Attendance',
    href: '/attendance',
    perm: 'attendance:read',
    about:
      'Attendance for one lesson of a course, useful in colleges and academies where students change rooms.',
  },
  {
    title: 'Your timetable',
    path: 'Academics → Timetables',
    href: '/academics/timetable',
    perm: 'academics:read',
    about: 'Your own weekly timetable: which class, course and room in each period.',
  },
  {
    title: 'Courses and enrolment',
    path: 'Academics → Courses',
    href: '/courses',
    perm: 'courses:read',
    about: 'A course is what a class studies (for example "Mathematics, Class 6").',
  },
  {
    title: 'Build course content: chapters and lessons',
    path: 'Courses → open a course → Course content',
    href: '/courses',
    perm: 'courses:read',
    about: 'Organise teaching material into chapters, sections and lessons.',
  },
  {
    title: 'Create an online quiz',
    path: 'Results → Assignments & Quizzes, or inside a course',
    href: '/assessments/new',
    perm: 'assessments:read',
    about: 'Online quizzes that students take on a computer or phone.',
  },
  {
    title: 'Mark answers and publish quiz results',
    path: 'Assignments & Quizzes → open quiz → attempts',
    href: '/assessments',
    perm: 'assessments:read',
    about: 'Review attempts, mark long answers and drawings, and release results.',
  },
  {
    title: 'Quiz analytics',
    path: 'Assignments & Quizzes → open quiz → Analytics',
    href: '/assessments',
    perm: 'assessments:read',
    about:
      'Shows how the class did: average, highest and lowest scores, a score spread, how many got each question right, and which wrong answers were popular.',
  },
  {
    title: 'Assignments and marks-only records',
    path: 'Results → Assignments & Quizzes',
    href: '/assessments',
    perm: 'assessments:read',
    about:
      "For work done on paper: create an assessment, enter each student's marks and publish them.",
  },
  {
    title: 'Pathways and certificates',
    path: 'Academics → Pathways',
    href: '/pathways',
    perm: 'assessments:read',
    about:
      'A pathway is a learning route made of several courses or lessons, such as "Basic Computer Skills".',
  },
  {
    title: 'Course discussions',
    path: 'Academics → Discussions',
    href: '/discussions',
    perm: 'assessments:read',
    about: 'A question-and-answer board for each course.',
  },
  {
    title: 'Learning analytics, points and awards',
    path: 'Results → Learning Analytics',
    href: '/learning',
    perm: 'assessments:read',
    about:
      "Shows each course's progress: lessons finished, quiz scores, active students and those falling behind.",
  },
  {
    title: 'Live meetings: teach a class online',
    path: 'Academics → Live Meetings',
    href: '/meetings',
    perm: 'meetings:host',
    about:
      'Run an online class inside Edura with video, screen sharing, a shared whiteboard and chat.',
  },
  {
    title: 'Record a meeting, with live subtitles',
    path: 'In a live meeting → Record',
    href: '/meetings',
    perm: 'meetings:host',
    about: 'Record your online class so students can watch it again.',
  },
  {
    title: 'My learning',
    path: 'Results → My Learning',
    href: '/learn',
    role: 'student',
    about:
      'Your home for learning: your courses, the next lesson to do, your points, streak, badges and skills.',
  },
  {
    title: 'Take a quiz',
    path: 'Results → My Quizzes',
    href: '/quizzes',
    role: 'student',
    about: 'Shows the quizzes your teachers have opened for you.',
  },
  {
    title: 'Submit homework',
    path: 'Academics → Homework',
    href: '/academics/homework',
    role: 'student',
    about: 'Your homework list with due dates.',
  },
  {
    title: 'Revision',
    path: 'Results → Revision',
    href: '/learn/revise',
    role: 'student',
    about:
      'Edura brings back questions you found hard, at the right time, so you remember them for longer.',
  },
  {
    title: 'My pathways and certificates',
    path: 'Results → My Pathways',
    href: '/learn/pathways',
    role: 'student',
    about: 'The learning routes your teacher has given you, with your progress.',
  },
  {
    title: 'Points, streaks, badges and leaderboard',
    path: 'Results → Leaderboard, My Learning',
    href: '/learn/leaderboard',
    role: 'student',
    about: 'You earn points for finishing lessons and quizzes.',
  },
  {
    title: 'Play & Learn games',
    path: 'Academics → Play & Learn',
    href: '/play',
    role: 'student',
    about:
      "Games your teacher made from the course's lesson notes: Memory Cards, Match It, Quiz Show, True or False, Fill the Gap, Sort the Baskets, Put in Order and Word Builder.",
  },
  {
    title: 'Timetable, attendance, results and fees',
    path: 'Academics → Timetables / Attendance; Results → My Results; Finance → Fees',
    href: '/results/my',
    role: 'student',
    about:
      'Your own timetable, attendance record, published results and report cards, and your fee vouchers and balance (download any voucher as a PDF from Fees).',
  },
  {
    title: 'Discussions and messages',
    path: 'Academics → Discussions, Messages',
    href: '/discussions',
    role: 'student',
    about: 'Ask questions in your course discussion, or message your teacher directly.',
  },
  {
    title: 'My certificates',
    path: 'Results → My Certificates',
    href: '/results/my-certificates',
    role: 'student',
    about:
      'Every certificate your institute has given you: merit, attendance, sports, class position and more.',
  },
  {
    title: 'My place in my class',
    path: 'Results → My Class Rank',
    href: '/results/my-class',
    role: 'student',
    about:
      'Where you stand in your class this term, from your exams, tests, quizzes, attendance, homework and behaviour.',
  },
  {
    title: 'Join a live class',
    path: 'Academics → Live Meetings, or the meeting notification',
    href: '/meetings',
    role: 'student',
    about: 'Your teacher can invite you to an online class.',
  },
  {
    title: 'Watch a class recording',
    path: 'Academics → Live Meetings → Recordings',
    href: '/meetings',
    role: 'student',
    about:
      'If your teacher recorded an online class you were invited to, you can watch it, or download it, for 72 hours after the class ends.',
  },
  {
    title: 'My exam dates',
    path: 'Results → Exam Dates',
    href: '/results/dates',
    role: 'student',
    about:
      "The date sheet your institute announced: each paper's day, time, length and format, and any holiday between papers.",
  },
  {
    title: "My children's progress",
    path: 'Results → Child Progress',
    href: '/family',
    role: 'guardian',
    about:
      'For each child linked to you: lessons done, points, streaks, skills and recent quiz results.',
  },
  {
    title: 'Attendance and absence alerts',
    path: 'Academics → Attendance',
    href: '/academics/attendance',
    role: 'guardian',
    about: "Your child's daily attendance.",
  },
  {
    title: 'Results and report cards',
    path: 'Results → My Results',
    href: '/results/my',
    role: 'guardian',
    about: "Your child's published exam results, report cards, and quiz and assignment marks.",
  },
  {
    title: 'Fees and receipts',
    path: 'Finance → Fees',
    href: '/fees',
    role: 'guardian',
    about: "Each child's fee vouchers, what each one is for, what is paid and what is still owed.",
  },
  {
    title: 'Homework, timetable and courses',
    path: 'Academics menu',
    href: '/academics/homework',
    role: 'guardian',
    about: "See your child's homework and due dates, weekly timetable and courses.",
  },
  {
    title: "Message your child's teachers",
    path: 'Communication → Messages',
    href: '/messages#new-message',
    role: 'guardian',
    about: 'Private messages with the teachers who teach your child and with the office.',
  },
  {
    title: "Your child's certificates and class place",
    path: 'Results → My Certificates, Results → My Class Rank',
    href: '/results/my-certificates',
    role: 'guardian',
    about: 'Certificates the institute has given your child, and their place in their class.',
  },
  {
    title: "Your child's exam dates",
    path: 'Results → Exam Dates',
    href: '/results/dates',
    role: 'guardian',
    about:
      "The date sheet the institute announced for each of your children: every paper's day, time, length and format.",
  },
  {
    title: 'Notifications',
    path: 'Bell in the top bar, or Communication → Notifications',
    href: '/communications/inbox',
    about:
      'Edura tells you about new events: an absence, a published result, a new calendar event, a fee reminder, a message and more.',
  },
  {
    title: 'Messages',
    path: 'Communication → Messages (or the messages icon in the top bar)',
    href: '/messages#new-message',
    about:
      'Private one-to-one conversations inside Edura, and one message to a whole group at once.',
  },
  {
    title: 'Announcements',
    path: 'Communication → Communications',
    href: '/communications',
    perm: 'comms:send',
    about:
      'Send a notice, class message, event or exam message to staff, students and guardians, or to one class only.',
  },
  {
    title: 'Incidents',
    path: 'Admin → Incidents',
    href: '/admin/incidents',
    perm: 'incidents:report',
    about:
      'Records behaviour, safety, bullying and other incidents, and tracks them until they are resolved.',
  },
  {
    title: 'Requisitions (supply requests)',
    path: 'Admin → Requisitions',
    href: '/requisitions',
    perm: 'requisitions:request',
    about:
      'Staff ask for supplies: stationery, equipment, furniture, maintenance, books, IT, event items and more.',
  },
  {
    title: 'Approvals',
    path: 'Admin → Approvals',
    href: '/approvals',
    role: 'staff',
    about: "Where requests that need someone's sign-off are decided.",
  },
  {
    title: 'Approval Rules',
    path: 'Admin → Approval Rules',
    href: '/admin/approval-rules',
    perm: 'approvals:manage',
    about:
      'Choose who has to approve each kind of request, in what order, from what amount, and after how many days a waiting request is flagged.',
  },
  {
    title: 'Background Tasks',
    path: 'Admin → Background Tasks',
    href: '/admin/background-tasks',
    perm: 'settings:manage',
    about: 'Edura does some work by itself in the background, such as reminders and daily checks.',
  },
  {
    title: 'Compose a message (Communications hub)',
    path: 'Communication → Compose',
    href: '/communications/compose',
    perm: 'comms:send',
    about:
      'Builds a message for exactly the people you choose and sends it inside Edura, and by email, WhatsApp or SMS where your organization has connected them.',
  },
  {
    title: 'Message templates',
    path: 'Communication → Message Templates',
    href: '/communications/templates',
    perm: 'comms:send',
    about:
      'Saves the wording you use again and again: fee due soon, fee overdue, absence, exam schedule, result published, holiday and emergency.',
  },
  {
    title: 'Campaigns and the delivery report',
    path: 'Communication → Campaigns, and Communication → Communications (dashboard)',
    href: '/communications/campaigns',
    perm: 'comms:send',
    about: 'Every message you send is a campaign.',
  },
  {
    title: 'Scheduled messages',
    path: 'Communication → Scheduled',
    href: '/communications/scheduled',
    perm: 'comms:send',
    about: 'Lists the messages waiting for their date and time.',
  },
  {
    title: 'Provider settings and automatic messages',
    path: 'Communication → Provider Settings',
    href: '/communications/providers',
    perm: 'comms:configure',
    about:
      'Connects email, WhatsApp and SMS, and sets the messages Edura sends by itself: fee reminders a number of days before and after the due date, and absence alerts to guardians.',
  },
  {
    title: 'Notification preferences',
    path: 'My Account → Account → Notification preferences, or the mobile app: Notifications → Notification preferences',
    href: '/account',
    about: 'Chooses which outside channels (email, WhatsApp, SMS) may be used to reach you.',
  },
  {
    title: 'Payroll dashboard',
    path: 'Finance → Payroll Dashboard',
    href: '/payroll',
    perm: 'payroll:read',
    about:
      'The month at a glance: the runs for this month and their status, runs waiting for approval, how many staff have a salary profile (and how many do not), the monthly basic pay, loans and advances still to recover, and the net pay of the last six months.',
  },
  {
    title: 'Salary components',
    path: 'Finance → Salary Components',
    href: '/payroll/components',
    perm: 'payroll:read',
    about: 'The building blocks of pay.',
  },
  {
    title: 'Salary structures',
    path: 'Finance → Salary Structures',
    href: '/payroll/structures',
    perm: 'payroll:read',
    about:
      'A ready-made list of components, such as one for teaching staff and one for support staff.',
  },
  {
    title: 'Salary profiles and pay history',
    path: 'Finance → Salary Profiles',
    href: '/payroll/profiles',
    perm: 'payroll:read',
    about:
      'What each staff member is paid: basic pay per month, their salary structure, their own amounts for particular components, and their bank account.',
  },
  {
    title: 'Income tax tables and payroll settings',
    path: 'Finance → Payroll Settings',
    href: '/payroll/settings',
    perm: 'payroll:read',
    about: 'Income tax slabs and the rules for counting a day.',
  },
  {
    title: 'Loans and advances',
    path: 'Finance → Loans & Advances',
    href: '/payroll/loans',
    perm: 'payroll:read',
    about:
      'Money paid to a staff member in advance and taken back in equal monthly installments from their pay.',
  },
  {
    title: 'Run payroll for a month',
    path: 'Finance → Run Payroll',
    href: '/payroll/run',
    perm: 'payroll:manage',
    about:
      "Works out everyone's pay for a month at one campus from their salary profile, staff attendance (absent days and late marks), approved unpaid leave and loans.",
  },
  {
    title: 'Approve and lock a payroll run',
    path: 'Finance → Payroll History → open a run',
    href: '/payroll/runs',
    perm: 'payroll:approve',
    about: 'A draft run is sent for approval.',
  },
  {
    title: 'Pay the staff: bank file and register',
    path: 'Finance → Payroll History → open an approved run',
    href: '/payroll/runs',
    perm: 'payroll:manage',
    about:
      'Once a run is approved you can download the bank transfer file (CSV, for staff who have a bank account) and the payroll register (Excel).',
  },
  {
    title: 'Correct a locked run: adjustment run',
    path: 'Finance → Payroll History → open a run → Start an adjustment run',
    href: '/payroll/runs',
    perm: 'payroll:manage',
    about: 'A locked run is never edited.',
  },
  {
    title: 'Payslips',
    path: 'Finance → Payroll History → open a run → a staff member',
    href: '/payroll/runs',
    perm: 'payroll:read',
    about:
      'A payslip shows gross pay, each earning and deduction with how it was worked out, income tax, loan installments and net pay.',
  },
  {
    title: 'Payroll reports',
    path: 'Finance → Payroll Reports',
    href: '/payroll/reports',
    perm: 'payroll:read',
    about:
      'Cost of approved and paid payroll by month, campus and department; totals for each component; and loans and advances still to recover.',
  },
  {
    title: 'My payslips',
    path: 'My Account → My Payslips (also in the mobile app)',
    href: '/payroll/my',
    role: 'staff',
    about:
      "A staff member's own payslips, once the month's payroll is approved: gross pay, deductions, net pay, how each line was worked out and a PDF.",
  },
  {
    title: 'Admissions dashboard',
    path: 'Admissions → Admissions Dashboard',
    href: '/admissions',
    perm: 'admissions:read',
    about:
      'A one-page view of the admission season: how many enquiries are open, how many are approved but not yet enrolled, how many enrolled, the conversion rate, and the follow-ups that are due.',
  },
  {
    title: 'Enquiries list',
    path: 'Admissions → Enquiries',
    href: '/admissions/enquiries',
    perm: 'admissions:read',
    about:
      'Every family that asked about a place, with the stage they are at and who follows them up next.',
  },
  {
    title: 'Add an enquiry',
    path: 'Admissions → Enquiries → Add enquiry',
    href: '/admissions/enquiries/new',
    perm: 'admissions:manage',
    about: 'Records a family that phoned, walked in or messaged.',
  },
  {
    title: 'Pipeline board',
    path: 'Admissions → Pipeline',
    href: '/admissions/pipeline',
    perm: 'admissions:read',
    about: 'Every enquiry as a card in its stage, from New to Enrolled.',
  },
  {
    title: 'Follow-ups',
    path: 'Admissions → Follow-ups',
    href: '/admissions/follow-ups',
    perm: 'admissions:read',
    about: 'A week calendar of the follow-ups you set, with the overdue ones listed first.',
  },
  {
    title: 'Application Review',
    path: 'Admissions → Application Review',
    href: '/admissions/review',
    perm: 'admissions:read',
    about:
      'A list of the enquiries whose entrance test result is in, or whose decision is waiting for approval, so decisions are made together.',
  },
  {
    title: 'Admission settings',
    path: 'Admissions → Admission Settings',
    href: '/admissions/settings',
    perm: 'admissions:read',
    about:
      'Controls the public enquiry form, whether decisions need approval, where families heard about you, and the stages enquiries pass through.',
  },
  {
    title: 'Application Status (guardians)',
    path: 'Admissions → Application Status',
    href: '/admissions/my',
    role: 'guardian',
    about: "Shows a guardian where their child's application stands, in plain words.",
  },
  {
    title: 'Item catalog and store places',
    path: 'Admin → Inventory → Item Catalog',
    href: '/inventory/items',
    perm: 'inventory:read',
    about: 'The list of everything you keep or own.',
  },
  {
    title: 'Stock levels and stock count',
    path: 'Admin → Inventory → Stock Levels',
    href: '/inventory/stock',
    perm: 'inventory:read',
    about:
      'Shows how many of each consumable item are in each place, what it is worth (the average of what you paid) and which items are low.',
  },
  {
    title: 'Receive, issue and transfer stock',
    path: 'Admin → Inventory → Receive Stock, Issue / Transfer',
    href: '/inventory/move',
    perm: 'inventory:manage',
    about:
      'Every change to stock is a line in an unchangeable history: goods received, stock issued to a person or class, stock moved between two places, counts and write-offs.',
  },
  {
    title: 'Suppliers and purchase orders',
    path: 'Admin → Inventory → Suppliers, Purchase Orders',
    href: '/inventory/purchase-orders',
    perm: 'inventory:read',
    about:
      'A purchase order (PO) is your order to a supplier: a numbered list of items, quantities and agreed prices.',
  },
  {
    title: 'Asset register, assign and return',
    path: 'Admin → Inventory → Asset Register',
    href: '/inventory/assets',
    perm: 'inventory:read',
    about:
      'The list of every asset with its tag (for example LAP-000012), serial number, place, who holds it and what it is worth today.',
  },
  {
    title: 'Asset labels and the phone app',
    path: 'Admin → Inventory → Asset Labels; mobile app Admin → Inventory → Asset Register',
    href: '/inventory/labels',
    perm: 'inventory:read',
    about: "Print stickers for your assets: an A4 sheet with each asset's tag and a QR code.",
  },
  {
    title: 'Maintenance, write-offs and disposal',
    path: 'Admin → Inventory → Asset Register, Write-offs',
    href: '/inventory/write-offs',
    perm: 'inventory:manage',
    about: 'Record repairs, and remove stock or assets that are lost, broken or no longer used.',
  },
  {
    title: 'Inventory reports',
    path: 'Admin → Inventory → Reports',
    href: '/inventory/reports',
    perm: 'inventory:read',
    about:
      'Four reports, each with a Download CSV button for your spreadsheet: stock valuation (quantity times the average price paid, by item and place), low stock (items at or below their reorder level), asset depreciation (cost, accumulated depreciation and value today for every asset) and movement history (every receipt, issue, transfer and count).',
  },
  {
    title: 'Inventory settings',
    path: 'Admin → Inventory → Settings',
    href: '/inventory/settings',
    perm: 'inventory:read',
    about: 'Four rules for the whole institute.',
  },
  {
    title: 'My Assets',
    path: 'My Account → My Assets (website and mobile app)',
    href: '/inventory/my-assets',
    role: 'staff',
    about:
      'Shows the equipment the organization has given to you: tag, item, serial number and since when.',
  },
  {
    title: 'AI Dashboard',
    path: 'AI Teacher → AI Dashboard',
    href: '/ai',
    perm: 'ai:use',
    about:
      'The front door of the AI tools: how many generations your organization has left this month, shortcuts to every tool, and your latest drafts.',
  },
  {
    title: 'Lesson Planner',
    path: 'AI Teacher → Lesson Planner (also in the mobile app)',
    href: '/ai/lesson-planner',
    perm: 'ai:use',
    about:
      'Writes a lesson plan from the grade, subject, topic and learning objectives you give: timings, steps, materials, checking understanding, homework and support for different learners.',
  },
  {
    title: 'Worksheet Generator',
    path: 'AI Teacher → Worksheet Generator',
    href: '/ai/worksheet',
    perm: 'ai:use',
    about:
      'Writes a worksheet with the question types, how many of each, the marks and the difficulty you choose: multiple choice, true or false, short answer, long answer, fill in the blanks and matching.',
  },
  {
    title: 'Academic Assistant',
    path: 'AI Teacher → Academic Assistant',
    href: '/ai/assistant',
    perm: 'ai:use',
    about:
      'Four helpers for the thinking around a lesson: explain a topic simply or in detail, plan revision day by day, suggest classroom activities, and map your learning objectives to your planned activities to show the gaps.',
  },
  {
    title: 'Saved Generations',
    path: 'AI Teacher → Saved Generations (also in the mobile app)',
    href: '/ai/generations',
    perm: 'ai:use',
    about: 'Everything you have generated, ready to open, edit, print or delete.',
  },
  {
    title: 'Exam Builder: questions from the bank and from AI',
    path: 'Results → Exam Papers → open a paper → Add questions',
    href: '/results/papers',
    perm: 'results:read',
    about:
      'Adds questions to the paper you are writing from the question bank or from an AI suggestion, warns about repeated questions and balances the marks.',
  },
  {
    title: 'Template Library',
    path: 'AI Teacher → Template Library',
    href: '/ai/templates',
    perm: 'ai:use',
    about:
      'Saved inputs for the AI forms, kept private or shared with everyone in the organization, so a good setup can be reused.',
  },
  {
    title: 'AI Settings',
    path: 'AI Teacher → AI Settings',
    href: '/ai/settings',
    perm: 'settings:manage',
    about:
      'Switches the AI tools on or off for the organization, sets how many generations are allowed each month and chooses which roles may use them.',
  },
  {
    title: 'Usage Analytics',
    path: 'AI Teacher → Usage Analytics',
    href: '/ai/usage',
    perm: 'settings:manage',
    about:
      'Shows how much the AI tools were used over the last 7, 30 or 90 days: by tool, by person and by day, with the estimated cost.',
  },
  {
    title: 'Reports',
    path: 'Reports → All Reports',
    href: '/reports',
    about: 'One place for the reports of your institute.',
  },
  {
    title: 'Scheduled reports',
    path: 'Reports → Scheduled Reports',
    href: '/reports/scheduled',
    about:
      'Makes a report on a timetable (every day, week or month, at a time you choose) and leaves the file for the people you pick.',
  },
  {
    title: 'Organization Dashboard',
    path: 'Admin → Organization Dashboard',
    href: '/admin/organization/dashboard',
    perm: 'org:reports',
    about:
      'The whole organization at a glance: active students, staff, student attendance over the last 30 days, fees collected this month and fees still outstanding, with a line for each institute.',
  },
  {
    title: 'Campus Comparison',
    path: 'Admin → Campus Comparison',
    href: '/admin/organization/comparison',
    perm: 'org:reports',
    about:
      'Puts the same measures side by side for every campus of every institute, for dates you choose: active students, seats in use, staff, students per teacher, student and staff attendance, fees billed, collected and outstanding, how much of what was due was collected, the average exam result and the pass rate.',
  },
  {
    title: 'Shared Library',
    path: 'Admin → Shared Library',
    href: '/admin/organization/library',
    perm: 'org:reports',
    about:
      'Head office writes a letter template, a policy or a course once, then copies it into the institutes that need it.',
  },
  {
    title: 'Organization defaults',
    path: 'Admin → Organization Dashboard, then Defaults',
    href: '/admin/organization/settings',
    perm: 'org:reports',
    about:
      'Settings head office sets once and applies to the institutes it chooses: the passing mark, the library fine per day, the working days and the colour.',
  },
  {
    title: 'Franchise billing',
    path: 'Admin → Franchise Billing',
    href: '/admin/organization/franchise',
    perm: 'org:reports',
    about: 'For organizations whose institutes are franchises of the head office.',
  },
  {
    title: 'Policies',
    path: 'Admin → Policies (students and guardians: My Account → School Policies)',
    href: '/admin/policies',
    about:
      "Your institute's policy documents, for example the conduct, fee or attendance policy: written in Edura or attached as a file, and shown to the roles you choose.",
  },
];
