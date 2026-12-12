// GENERATED from docs/user-guide/build.py (LINKS) by docs/user-guide/export-assistant.py. Do not
// edit by hand. The search box lists a feature only when its page is in the person's menu and they
// hold `perm` / have `role` (the same gates Rahbar uses).
export interface Feature {
  title: string;
  /** How to get there through the menus, as the user guide says it. */
  path: string;
  href: string;
  perm?: string;
  role?: 'student' | 'guardian';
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
      'Edura plays short, soft sounds so you know something happened without looking: a light tick when you press a button, a click when you switch something on or off, a chime when a save works, a low tone when something goes wrong, a ping for a new notification or message, and right, wrong and level-cleared sounds in Play & Learn games.',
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
    title: "Your organization's web address",
    path: 'Admin → Settings',
    href: '/admin/settings',
    perm: 'settings:read',
    about:
      "Every organization has its own address: https://<organization code>.<Edura's domain>, for example beacon.edura.com.",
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
      "Shows your current plan, trial days left, how many students and teachers you have against your plan's limits, the estimated monthly charge and the history of plan changes, with the three plans side by side: Basic (PKR 30 per student a month + PKR 20 one-time enrolment, up to 180 students and 15 teachers, one campus), Standard (PKR 40 + PKR 20, up to 450 students and 35 teachers, adds finance, gradebook and remarks, staff attendance with face check-in, phone alerts, custom roles, library, incidents, requisitions and one sub-campus) and Enterprise (PKR 50 + PKR 25, any number of students and up to 150 teachers, adds the learning platform, Early Literacy, Play & Learn, Live Meetings, unlimited campuses, several institutes in one organization and Integrations: API keys and webhooks).",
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
      'Adds a whole list of students, or of staff, at once from the list you already have: a PDF or a CSV file.',
  },
  {
    title: 'Export, bulk archive and restore',
    path: 'People → Students → Import, export and bulk actions',
    href: '/students/tools',
    perm: 'people:manage',
    about:
      'Downloads your student list as an Excel file, and lets you archive or restore many students in one go (for example, a graduating class).',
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
      'Change the wording of the five ready-made letters to suit your organization, or add your own for students or for staff.',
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
    title: 'Subjects',
    path: 'Academics → Subjects',
    href: '/academics/subjects',
    perm: 'academics:manage',
    about:
      'The list of subjects your organization teaches, assigned to the classes that study them.',
  },
  {
    title: 'Timetables',
    path: 'Academics → Timetables',
    href: '/academics/timetable',
    about: 'A weekly timetable for each class.',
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
    title: 'Mark class attendance',
    path: 'Academics → Attendance',
    href: '/academics/attendance',
    perm: 'attendance:read',
    about: 'Marks each student present, late or absent for the day.',
  },
  {
    title: 'Subject (course) attendance',
    path: 'Academics → Subject Attendance, or Academics → Courses → open a course → Attendance',
    href: '/attendance',
    perm: 'attendance:read',
    about:
      'Attendance for one subject period, useful in colleges and academies where students change rooms.',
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
    about:
      'A course is a subject taught to one or more classes (for example "Mathematics, Class 6").',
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
    title: 'Early literacy',
    path: 'Academics → Early Literacy',
    href: '/literacy',
    perm: 'assessments:read',
    about:
      'Short activities for young children: letters, phonics, vocabulary, reading, counting, number words and number facts, at three levels.',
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
    title: 'Early literacy activities',
    path: 'Academics → Early Literacy',
    href: '/literacy',
    role: 'student',
    about: 'Fun short activities with letters, sounds, words, reading and numbers.',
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
    about: 'Private one-to-one conversations inside Edura.',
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
];
