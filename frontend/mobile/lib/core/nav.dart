import '../features/auth/session.dart';

/// The app's own screen for a website link (from Rahbar or a notification), or null when that page
/// is only on the website.
String? appRoute(String href) {
  final path = Uri.tryParse(href)?.path ?? '';
  const same = {
    '/dashboard',
    '/approvals', // os-s1
    '/fees',
    '/messages',
    '/messages/new',
    '/results/certificates',
    '/results/leaderboard',
    '/results/certificate-designs',
    '/results/certificate-designs/new',
    '/results/my-certificates',
    '/results/my-class',
    '/leave', // os-s3
    '/leave/new',
    '/appraisals',
    '/hr/leave',
    '/hr/my',
    '/payroll/my', // os-s4
    '/admissions/my', // os-s5
    '/admissions/enquiries', // os-s5
    '/admissions/follow-ups', // os-s5
    '/inventory/my-assets', // os-s8
    '/ai/lesson-planner',
    '/ai/generations',
  };
  if (same.contains(path)) return path;
  // Issue keeps its query: ?classId=&top3= from the leaderboard.
  if (path == '/results/certificates/new') {
    final q = Uri.parse(href).query;
    return q.isEmpty ? path : '$path?$q';
  }
  // os-s8: a label's address (/inventory/assets/tag/<tag>) opens the asset in the app.
  final tag = RegExp(r'^/inventory/assets/tag/([A-Za-z0-9-]{3,40})$').firstMatch(path);
  if (tag != null) return '/inventory/scan?code=${tag.group(1)}';
  final mapped = const {
    '/academics/attendance': '/attendance',
    '/finance/collect': '/collect-fee',
    '/communications/inbox': '/notifications',
    '/account': '/profile',
  }[path];
  if (mapped != null) return mapped;
  final id = RegExp(r'^/(fees|messages|students|approvals|appraisals|results/certificate-designs|payroll/my|ai/generations)/([0-9a-f-]{36})$')
      .firstMatch(path);
  return id == null ? null : path;
}

/// The menu, copied from the website's sidebar (frontend/web/app/(app)/nav-config.ts): same groups,
/// names, order and visibility rules. Keep the two in step. [route] is set when the screen is in
/// the app; the rest open on the website for now. Hiding an item is only tidiness: the backend
/// still checks every request.
class NavItem {
  const NavItem(
    this.label, {
    this.route,
    this.perm,
    this.feature,
    this.family = false,
    this.everyone = false,
    this.staff = false, // os-s1
    this.student = false,
    this.guardian = false,
    this.section,
  });
  final String label;
  final String? route;
  final String? perm; // shown to holders of this permission
  final String? feature; // paid plan feature; hidden when the plan lacks it
  final bool family; // also students and guardians (their own data)
  final bool everyone;
  final bool staff; // os-s1: everyone signed in except students and guardians
  final bool student;
  final bool guardian;
  final String? section; // sub-heading inside the group, as on the website

  /// `visible()` in nav-config.ts.
  bool visibleTo(Session s) {
    final isStudent = s.roles.contains('student');
    final isGuardian = s.roles.contains('guardian');
    return (feature == null || s.features.contains(feature)) &&
        (everyone ||
            (staff && !isStudent && !isGuardian) || // os-s1
            (perm != null && s.can(perm!)) ||
            (family && (isStudent || isGuardian)) ||
            (student && isStudent) ||
            (guardian && isGuardian));
  }
}

class NavGroup {
  const NavGroup(this.label, this.icon, this.items);
  final String label;
  final String icon;
  final List<NavItem> items;
}

const nav = [
  NavGroup('Academics', 'book', [
    NavItem('Classes & Year Groups', perm: 'academics:read'),
    NavItem('Subjects', perm: 'academics:manage'),
    NavItem('Academic Periods', perm: 'academics:read'),
    NavItem('Calendar', everyone: true),
    NavItem('Timetables', route: '/timetable', perm: 'academics:read', family: true), // os-s7: the published timetable
    NavItem('Promotions', perm: 'academics:manage'),
    NavItem(
      'Attendance',
      route: '/attendance',
      perm: 'attendance:read',
      family: true,
    ),
    NavItem('Subject Attendance', perm: 'attendance:read'),
    NavItem(
      'Phones on Campus',
      feature: 'phone_alerts',
      perm: 'attendance:mark',
    ),
    NavItem('Homework', perm: 'homework:manage', family: true),
    NavItem('Library', feature: 'library', perm: 'library:read'),
    NavItem('Courses', perm: 'courses:read', family: true),
    NavItem('Pathways', feature: 'learning', perm: 'assessments:read'),
    NavItem(
      'Early Literacy',
      feature: 'literacy',
      perm: 'assessments:read',
      student: true,
    ),
    NavItem(
      'Play & Learn',
      feature: 'games',
      perm: 'games:manage',
      student: true,
    ),
    NavItem(
      'Discussions',
      feature: 'learning',
      perm: 'assessments:read',
      student: true,
    ),
  ]),
  NavGroup('Results', 'chart', [
    NavItem('Results', perm: 'results:read'),
    NavItem('My Results', family: true),
    NavItem(
      'Class Leaderboard',
      route: '/results/leaderboard',
      perm: 'results:read',
    ),
    NavItem('My Class Rank', route: '/results/my-class', family: true),
    NavItem(
      'Certificates',
      route: '/results/certificates',
      perm: 'results:enter',
    ),
    NavItem('My Certificates', route: '/results/my-certificates', family: true),
    NavItem('My Letters', route: '/letters', family: true),
    NavItem(
      'Certificate Designs',
      route: '/results/certificate-designs',
      perm: 'results:manage',
    ),
    NavItem('My Learning', feature: 'learning', student: true),
    NavItem('My Quizzes', feature: 'learning', student: true),
    NavItem('Revision', feature: 'learning', student: true),
    NavItem('My Pathways', feature: 'learning', student: true),
    NavItem('Leaderboard', feature: 'learning', student: true),
    NavItem(
      'Learning Analytics',
      feature: 'learning',
      perm: 'assessments:read',
    ),
    NavItem('Child Progress', feature: 'learning', guardian: true),
    NavItem('Gradebook', feature: 'report_cards', perm: 'results:read'),
    NavItem('Teacher Remarks', feature: 'report_cards', perm: 'results:read'),
    NavItem('Aptitude Ratings', feature: 'report_cards', perm: 'results:read'),
    NavItem('Comment Bank', feature: 'report_cards', perm: 'results:read'),
    NavItem('Report Settings', perm: 'results:read'),
    NavItem('Assignments & Quizzes', perm: 'assessments:read', family: true),
  ]),
  // os-s9: the AI teacher suite; the phone has the Lesson Planner and Saved Generations.
  NavGroup('AI Teacher', 'teacher', [
    NavItem('AI Dashboard', feature: 'ai_teacher', perm: 'ai:use'),
    NavItem('Lesson Planner', route: '/ai/lesson-planner', feature: 'ai_teacher', perm: 'ai:use'),
    NavItem('Worksheet Generator', feature: 'ai_teacher', perm: 'ai:use'),
    NavItem('Academic Assistant', feature: 'ai_teacher', perm: 'ai:use'),
    NavItem('Exam Builder', feature: 'ai_teacher', perm: 'ai:use'),
    NavItem('Saved Generations', route: '/ai/generations', feature: 'ai_teacher', perm: 'ai:use'),
    NavItem('Template Library', feature: 'ai_teacher', perm: 'ai:use'),
    NavItem('AI Settings', feature: 'ai_teacher', perm: 'settings:manage'),
    NavItem('Usage Analytics', feature: 'ai_teacher', perm: 'settings:manage'),
  ]),
  NavGroup('People', 'students', [
    NavItem('Students', perm: 'people:read'),
    NavItem('Alumni', perm: 'people:read'),
    NavItem('Student Store', perm: 'people:manage'),
    NavItem('Quotes', perm: 'people:manage'),
    NavItem('Staff', perm: 'people:read'),
    NavItem(
      'Staff Attendance',
      feature: 'staff_attendance',
      perm: 'people:read',
    ),
    NavItem('Users & Roles', perm: 'members:read'),
    NavItem('Roles & Permissions', perm: 'roles:read'),
    NavItem('Archived Accounts', perm: 'people:manage'),
  ]),
  // os-s3: HR (employment records, leave, appraisals). Leave is on every plan; the rest needs the Standard plan.
  NavGroup('HR', 'clipboard', [
    NavItem('HR Dashboard', feature: 'hr', perm: 'hr:read'),
    NavItem('Staff Directory', feature: 'hr', perm: 'hr:read'),
    NavItem('My HR Record', route: '/hr/my', feature: 'hr', staff: true),
    NavItem('My Leave', route: '/leave', staff: true, section: 'Leave'),
    NavItem('Leave Applications', route: '/hr/leave', perm: 'leave:approve', section: 'Leave'),
    NavItem('Leave Calendar', perm: 'leave:approve', section: 'Leave'),
    NavItem('Leave Reports', perm: 'hr:read', section: 'Leave'),
    NavItem('Leave Types', perm: 'hr:manage', section: 'Leave'),
    NavItem('My Appraisals', route: '/appraisals', feature: 'hr', staff: true, section: 'Appraisals'),
    NavItem('Appraisal Cycles', feature: 'hr', perm: 'appraisals:manage', section: 'Appraisals'),
  ]),
  // os-s5: Admission CRM (Standard plan and up), as on the website.
  NavGroup('Admissions', 'cap', [
    NavItem('Admissions Dashboard', feature: 'admissions', perm: 'admissions:read'),
    NavItem('Enquiries', route: '/admissions/enquiries', feature: 'admissions', perm: 'admissions:read'),
    NavItem('Pipeline', feature: 'admissions', perm: 'admissions:read'),
    NavItem('Follow-ups', route: '/admissions/follow-ups', feature: 'admissions', perm: 'admissions:read'),
    NavItem('Application Review', feature: 'admissions', perm: 'admissions:read'),
    NavItem('Admission Settings', feature: 'admissions', perm: 'admissions:read'),
    NavItem('Application Status', route: '/admissions/my', feature: 'admissions', guardian: true),
  ]),
  NavGroup('Communication', 'chat', [
    NavItem('Messages', route: '/messages', everyone: true),
    NavItem('Communications', perm: 'comms:send'),
    NavItem(
      'Compose',
      perm: 'comms:send',
      feature: 'comms_channels',
    ), // os-s6 (web only)
    NavItem(
      'Campaigns',
      perm: 'comms:send',
      feature: 'comms_channels',
    ), // os-s6 (web only)
    NavItem(
      'Scheduled',
      perm: 'comms:send',
      feature: 'comms_channels',
    ), // os-s6 (web only)
    NavItem(
      'Message Templates',
      perm: 'comms:send',
      feature: 'comms_channels',
    ), // os-s6 (web only)
    NavItem(
      'Provider Settings',
      perm: 'comms:configure',
      feature: 'comms_channels',
    ), // os-s6 (web only)
    NavItem('Notifications', route: '/notifications', everyone: true),
    NavItem('Review Chats', perm: 'settings:manage'),
  ]),
  NavGroup('Finance', 'fees', [
    NavItem(
      'Fees',
      route: '/fees',
      perm: 'fees:read',
      family: true,
      section: 'Fees',
    ),
    NavItem('Create Vouchers', perm: 'fees:manage', section: 'Fees'),
    NavItem(
      'Collect Fee',
      route: '/collect-fee',
      perm: 'fees:manage',
      section: 'Fees',
    ),
    NavItem('Student Fee Record', perm: 'fees:read', section: 'Fees'),
    NavItem('Fee Structures', feature: 'finance', perm: 'finance:read', section: 'Fees'),
    NavItem('Fee Adjustments', feature: 'finance', perm: 'finance:read', section: 'Fees'),
    NavItem('Fee Collectors', feature: 'finance', perm: 'finance:read', section: 'Fees'),
    NavItem('Financial Overview', feature: 'finance', perm: 'finance:read', section: 'Accounts'),
    NavItem('Income & Expenses', feature: 'finance', perm: 'finance:read', section: 'Accounts'),
    // os-s4: Payroll (the pages stay on the website; My Payslips is in the app)
    NavItem('Payroll Dashboard', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Run Payroll', feature: 'payroll', perm: 'payroll:manage', section: 'Payroll'),
    NavItem('Payroll History', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Salary Profiles', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Salary Components', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Salary Structures', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Loans & Advances', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Payroll Reports', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Payroll Settings', feature: 'payroll', perm: 'payroll:read', section: 'Payroll'),
    NavItem('Upgrade Plan', perm: 'settings:read', section: 'Subscription'),
  ]),
  NavGroup('Admin', 'settings', [
    NavItem('Settings', perm: 'settings:read'),
    NavItem('Organization', perm: 'billing:manage'),
    NavItem('Campuses', perm: 'campuses:manage'),
    NavItem('Incidents', feature: 'incidents', perm: 'incidents:report'),
    NavItem('Audit Log', perm: 'audit:read'),
    NavItem('Requisitions', feature: 'requisitions', perm: 'requisitions:request'),
    NavItem('Approvals', route: '/approvals', staff: true), // os-s1
    NavItem('Approval Rules', perm: 'approvals:manage'), // os-s1: website only
    NavItem('Background Tasks', perm: 'settings:manage'), // os-s1: website only
    // os-s8: Inventory (Enterprise), as the website's Inventory section. Stock levels, receiving,
    // purchase orders and reports are website-only; the app has the asset scan and the stock count.
    NavItem('Inventory', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
    NavItem('Item Catalog', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
    NavItem('Stock Levels', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
    NavItem(
      'Stock Count',
      route: '/inventory/count',
      feature: 'inventory',
      perm: 'inventory:manage',
      section: 'Inventory',
    ),
    NavItem('Issue / Transfer', feature: 'inventory', perm: 'inventory:manage', section: 'Inventory'),
    NavItem('Receive Stock', feature: 'inventory', perm: 'inventory:manage', section: 'Inventory'),
    NavItem('Purchase Orders', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
    NavItem('Suppliers', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
    NavItem(
      'Asset Register',
      route: '/inventory/scan',
      feature: 'inventory',
      perm: 'inventory:read',
      section: 'Inventory',
    ),
    NavItem('Asset Labels', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
    NavItem('Inventory Reports', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
    NavItem('Inventory Settings', feature: 'inventory', perm: 'inventory:read', section: 'Inventory'),
  ]),
  NavGroup('My Account', 'user', [
    NavItem('My Account', route: '/profile', everyone: true),
    NavItem('My Payslips', route: '/payroll/my', staff: true), // os-s4
    NavItem('Change Password', everyone: true),
    NavItem('Security', everyone: true),
    NavItem('Connected AI Apps', everyone: true),
    NavItem(
      'My Assets',
      route: '/inventory/my-assets',
      feature: 'inventory',
      perm: 'requisitions:request',
    ), // os-s8
  ]),
];
