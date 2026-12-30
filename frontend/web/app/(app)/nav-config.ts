// The eight primary modules and their dropdown pages. An entry is listed only once its page exists.
export interface NavItem {
  label: string;
  href: string;
  /** Shown to holders of this permission. */
  perm?: string;
  /** Also shown to students and guardians (their own data). */
  family?: boolean;
  /** os-s10: shown to holders of any one of these permissions. */
  anyPerm?: string[];
  /** Shown to every signed-in person. */
  everyone?: boolean;
  /** Staff: every signed-in person except students and guardians (os-s1). */
  staff?: boolean;
  /** Students only (not guardians): things a student does for themselves, like taking a quiz. */
  student?: boolean;
  /** Guardians only: their children's progress. */
  guardian?: boolean;
  /** The Super Admin (Owner role) only. */
  owner?: boolean;
  /** Paid plan feature (plans.features); hidden when the school's plan lacks it. */
  feature?: string;
  /** Sub-heading inside the dropdown; shown above the first visible entry of each run. */
  section?: string;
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
      { label: 'Academic Periods', href: '/academics/periods', perm: 'academics:read' },
      { label: 'Calendar', href: '/academics/calendar', everyone: true },
      { label: 'Timetables', href: '/academics/timetable', perm: 'academics:read', family: true },
      // os-s7: Standard plan and up; the manual editor above stays on every plan.
      {
        label: 'Timetable Generator',
        href: '/academics/timetable/generator',
        perm: 'academics:manage',
        feature: 'timetable_generator',
      },
      { label: 'Promotions', href: '/academics/promotions', perm: 'academics:manage' },
      { label: 'Attendance', href: '/academics/attendance', perm: 'attendance:read', family: true },
      { label: 'Course Attendance', href: '/attendance', perm: 'attendance:read' },
      // Administrators see the school, class teachers their own class.
      {
        label: 'Phones on Campus',
        href: '/academics/phones',
        feature: 'phone_alerts',
        perm: 'attendance:mark',
      },
      { label: 'Homework', href: '/academics/homework', perm: 'homework:manage', family: true },
      { label: 'Library', href: '/academics/library', feature: 'library', perm: 'library:read' },
      { label: 'Courses', href: '/courses', perm: 'courses:read', family: true },
      { label: 'Pathways', href: '/pathways', feature: 'learning', perm: 'assessments:read' },
      {
        label: 'Play & Learn',
        href: '/play',
        feature: 'games',
        perm: 'games:manage',
        student: true,
      },
      {
        label: 'Live Meetings',
        href: '/meetings',
        feature: 'meetings',
        perm: 'meetings:host',
        student: true,
      },
      {
        label: 'Discussions',
        href: '/discussions',
        feature: 'learning',
        perm: 'assessments:read',
        student: true,
      },
    ],
  },
  {
    label: 'Results',
    items: [
      { label: 'Results', href: '/results/exams', perm: 'results:read' },
      { label: 'Schedule Exams', href: '/results/exams/schedule', perm: 'results:manage' },
      { label: 'Exam Papers', href: '/results/papers', perm: 'results:read' },
      { label: 'My Results', href: '/results/my', family: true },
      { label: 'Exam Dates', href: '/results/dates', family: true },
      { label: 'My Certificates', href: '/results/my-certificates', family: true },
      { label: 'My Class Rank', href: '/results/my-class', family: true },
      { label: 'Class Leaderboard', href: '/results/leaderboard', perm: 'results:read' },
      // Teachers issue to their classes; results:manage holders (administrators) also hold results:enter.
      { label: 'Certificates', href: '/results/certificates', perm: 'results:enter' },
      {
        label: 'Certificate Designs',
        href: '/results/certificate-designs',
        perm: 'results:manage',
      },
      { label: 'My Learning', href: '/learn', feature: 'learning', student: true },
      { label: 'My Quizzes', href: '/quizzes', feature: 'learning', student: true },
      { label: 'Revision', href: '/learn/revise', feature: 'learning', student: true },
      { label: 'My Pathways', href: '/learn/pathways', feature: 'learning', student: true },
      { label: 'Leaderboard', href: '/learn/leaderboard', feature: 'learning', student: true },
      {
        label: 'Learning Analytics',
        href: '/learning',
        feature: 'learning',
        perm: 'assessments:read',
      },
      { label: 'Child Progress', href: '/family', feature: 'learning', guardian: true },
      {
        label: 'Gradebook',
        href: '/results/gradebook',
        feature: 'report_cards',
        perm: 'results:read',
      },
      {
        label: 'Teacher Remarks',
        href: '/results/remarks',
        feature: 'report_cards',
        perm: 'results:read',
      },
      {
        label: 'Aptitude Ratings',
        href: '/results/aptitude',
        feature: 'report_cards',
        perm: 'results:read',
      },
      {
        label: 'Comment Bank',
        href: '/results/comments',
        feature: 'report_cards',
        perm: 'results:read',
      },
      { label: 'Report Settings', href: '/results/settings', perm: 'results:read' },
      {
        label: 'Assignments & Quizzes',
        href: '/assessments',
        perm: 'assessments:read',
        family: true,
      },
    ],
  },
  // os-s9: the AI teacher suite (Enterprise plan feature `ai_teacher`, permission `ai:use`).
  {
    label: 'AI Teacher',
    items: [
      { label: 'AI Dashboard', href: '/ai', feature: 'ai_teacher', perm: 'ai:use' },
      {
        label: 'Lesson Planner',
        href: '/ai/lesson-planner',
        feature: 'ai_teacher',
        perm: 'ai:use',
      },
      {
        label: 'Worksheet Generator',
        href: '/ai/worksheet',
        feature: 'ai_teacher',
        perm: 'ai:use',
      },
      { label: 'Academic Assistant', href: '/ai/assistant', feature: 'ai_teacher', perm: 'ai:use' },
      { label: 'Exam Builder', href: '/results/papers', feature: 'ai_teacher', perm: 'ai:use' },
      {
        label: 'Saved Generations',
        href: '/ai/generations',
        feature: 'ai_teacher',
        perm: 'ai:use',
      },
      { label: 'Template Library', href: '/ai/templates', feature: 'ai_teacher', perm: 'ai:use' },
      {
        label: 'AI Settings',
        href: '/ai/settings',
        feature: 'ai_teacher',
        perm: 'settings:manage',
      },
      {
        label: 'Usage Analytics',
        href: '/ai/usage',
        feature: 'ai_teacher',
        perm: 'settings:manage',
      },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Students', href: '/students', perm: 'people:read' },
      { label: 'Alumni', href: '/people/alumni', perm: 'people:read' },
      { label: 'Student Store', href: '/store', perm: 'people:manage' },
      { label: 'Quotes', href: '/quotes', perm: 'people:manage' },
      { label: 'Staff', href: '/staff', perm: 'people:read' },
      {
        label: 'Staff Attendance',
        href: '/people/staff-attendance',
        feature: 'staff_attendance',
        perm: 'people:read',
      },
      { label: 'Users & Roles', href: '/people/users', perm: 'members:read' },
      { label: 'Contact Changes', href: '/contact-changes', owner: true },
      { label: 'Roles & Permissions', href: '/people/roles', perm: 'roles:read' },
      { label: 'Archived Accounts', href: '/people/archived', perm: 'people:manage' },
      { label: 'Letter Templates', href: '/people/letter-templates', perm: 'letters:manage' },
    ],
  },
  // os-s3: HR (employment records, leave, appraisals). Leave is on every plan; the rest needs the Standard plan.
  {
    label: 'HR',
    items: [
      { label: 'HR Dashboard', href: '/hr', feature: 'hr', perm: 'hr:read' },
      { label: 'Staff Directory', href: '/hr/staff', feature: 'hr', perm: 'hr:read' },
      { label: 'My HR Record', href: '/hr/my', feature: 'hr', staff: true },
      { label: 'My Leave', href: '/leave', staff: true, section: 'Leave' },
      { label: 'Leave Applications', href: '/hr/leave', perm: 'leave:approve', section: 'Leave' },
      {
        label: 'Leave Calendar',
        href: '/hr/leave/calendar',
        perm: 'leave:approve',
        section: 'Leave',
      },
      { label: 'Leave Reports', href: '/hr/leave/report', perm: 'hr:read', section: 'Leave' },
      { label: 'Leave Types', href: '/hr/leave/types', perm: 'hr:manage', section: 'Leave' },
      {
        label: 'My Appraisals',
        href: '/appraisals',
        feature: 'hr',
        staff: true,
        section: 'Appraisals',
      },
      {
        label: 'Appraisal Cycles',
        href: '/hr/appraisals',
        feature: 'hr',
        perm: 'appraisals:manage',
        section: 'Appraisals',
      },
    ],
  },
  // os-s5: Admission CRM (Standard plan and up).
  {
    label: 'Admissions',
    items: [
      {
        label: 'Admissions Dashboard',
        href: '/admissions',
        feature: 'admissions',
        perm: 'admissions:read',
      },
      {
        label: 'Enquiries',
        href: '/admissions/enquiries',
        feature: 'admissions',
        perm: 'admissions:read',
      },
      {
        label: 'Pipeline',
        href: '/admissions/pipeline',
        feature: 'admissions',
        perm: 'admissions:read',
      },
      {
        label: 'Follow-ups',
        href: '/admissions/follow-ups',
        feature: 'admissions',
        perm: 'admissions:read',
      },
      {
        label: 'Application Review',
        href: '/admissions/review',
        feature: 'admissions',
        perm: 'admissions:read',
      },
      {
        label: 'Admission Settings',
        href: '/admissions/settings',
        feature: 'admissions',
        perm: 'admissions:read',
      },
      {
        label: 'Application Status',
        href: '/admissions/my',
        feature: 'admissions',
        guardian: true,
      },
    ],
  },
  {
    label: 'Communication',
    items: [
      { label: 'Messages', href: '/messages', everyone: true },
      { label: 'Communications', href: '/communications', perm: 'comms:send' },
      {
        label: 'Compose',
        href: '/communications/compose',
        perm: 'comms:send',
        feature: 'comms_channels',
      }, // os-s6
      {
        label: 'Campaigns',
        href: '/communications/campaigns',
        perm: 'comms:send',
        feature: 'comms_channels',
      }, // os-s6
      {
        label: 'Scheduled',
        href: '/communications/scheduled',
        perm: 'comms:send',
        feature: 'comms_channels',
      }, // os-s6
      {
        label: 'Message Templates',
        href: '/communications/templates',
        perm: 'comms:send',
        feature: 'comms_channels',
      }, // os-s6
      {
        label: 'Provider Settings',
        href: '/communications/providers',
        perm: 'comms:configure',
        feature: 'comms_channels',
      }, // os-s6
      { label: 'Notifications', href: '/communications/inbox', everyone: true },
      { label: 'Review Chats', href: '/messages/review', perm: 'settings:manage' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { label: 'Fees', href: '/fees', perm: 'fees:read', family: true, section: 'Fees' },
      { label: 'Create Vouchers', href: '/fees/new', perm: 'fees:manage', section: 'Fees' },
      { label: 'Collect Fee', href: '/finance/collect', perm: 'fees:manage', section: 'Fees' },
      // os-s2: receipts, fee heads, concessions, defaulters, refunds, reconciliation, reports, online payments
      {
        label: 'Receipts',
        href: '/fees/receipts',
        perm: 'fees:read',
        family: true,
        section: 'Fees',
      },
      { label: 'Fee Heads', href: '/finance/heads', perm: 'fees:read', section: 'Fees' }, // os-s2
      {
        label: 'Concessions & Scholarships',
        href: '/finance/concessions',
        perm: 'fees:read',
        section: 'Fees',
      }, // os-s2
      { label: 'Defaulters', href: '/finance/defaulters', perm: 'finance:read', section: 'Fees' }, // os-s2
      {
        label: 'Refunds & Approvals',
        href: '/finance/refunds',
        perm: 'finance:read',
        section: 'Fees',
      }, // os-s2
      {
        label: 'Bank Reconciliation',
        href: '/finance/reconciliation',
        perm: 'finance:read',
        section: 'Fees',
      }, // os-s2
      {
        label: 'Online Payments',
        href: '/finance/gateway',
        perm: 'settings:manage',
        section: 'Fees',
      }, // os-s2
      {
        label: 'Student Fee Record',
        href: '/finance/students',
        perm: 'fees:read',
        section: 'Fees',
      },
      {
        label: 'Fee Structures',
        href: '/finance/structures',
        feature: 'finance',
        perm: 'finance:read',
        section: 'Fees',
      },
      {
        label: 'Fee Adjustments',
        href: '/finance/adjustments',
        feature: 'finance',
        perm: 'finance:read',
        section: 'Fees',
      },
      {
        label: 'Fee Collectors',
        href: '/finance/collectors',
        feature: 'finance',
        perm: 'finance:read',
        section: 'Fees',
      },
      {
        label: 'Financial Overview',
        href: '/finance/overview',
        feature: 'finance',
        perm: 'finance:read',
        section: 'Accounts',
      },
      {
        label: 'Finance Reports',
        href: '/finance/reports',
        perm: 'finance:read',
        section: 'Accounts',
      }, // os-s2
      {
        label: 'Income & Expenses',
        href: '/finance/ledger',
        feature: 'finance',
        perm: 'finance:read',
        section: 'Accounts',
      },
      // os-s4: Payroll
      {
        label: 'Payroll Dashboard',
        href: '/payroll',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Run Payroll',
        href: '/payroll/run',
        feature: 'payroll',
        perm: 'payroll:manage',
        section: 'Payroll',
      },
      {
        label: 'Payroll History',
        href: '/payroll/runs',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Salary Profiles',
        href: '/payroll/profiles',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Salary Components',
        href: '/payroll/components',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Salary Structures',
        href: '/payroll/structures',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Loans & Advances',
        href: '/payroll/loans',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Payroll Reports',
        href: '/payroll/reports',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Payroll Settings',
        href: '/payroll/settings',
        feature: 'payroll',
        perm: 'payroll:read',
        section: 'Payroll',
      },
      {
        label: 'Upgrade Plan',
        href: '/admin/subscription',
        perm: 'settings:read',
        section: 'Subscription',
      },
    ],
  },
  // os-s10: the reports hub; each report still checks its own permission and plan feature
  {
    label: 'Reports',
    items: [
      {
        label: 'All Reports',
        href: '/reports',
        anyPerm: [
          'fees:read',
          'finance:read',
          'attendance:read',
          'people:read',
          'results:read',
          'org:reports',
        ],
      },
      {
        label: 'Scheduled Reports',
        href: '/reports/scheduled',
        anyPerm: [
          'fees:read',
          'finance:read',
          'attendance:read',
          'people:read',
          'results:read',
          'org:reports',
        ],
      },
    ],
  },
  {
    label: 'Admin',
    items: [
      { label: 'Settings', href: '/admin/settings', perm: 'settings:read' },
      { label: 'Custom Fields', href: '/admin/custom-fields', perm: 'settings:manage' },
      { label: 'Organization', href: '/admin/organization', perm: 'billing:manage' },
      // os-s10: head office pages (Super Admin, Enterprise) and the policies head office shared
      {
        label: 'Organization Dashboard',
        href: '/admin/organization/dashboard',
        feature: 'org_reports',
        perm: 'org:reports',
      },
      {
        label: 'Campus Comparison',
        href: '/admin/organization/comparison',
        feature: 'org_reports',
        perm: 'org:reports',
      },
      {
        label: 'Shared Library',
        href: '/admin/organization/library',
        feature: 'org_reports',
        perm: 'org:reports',
      },
      {
        label: 'Franchise Billing',
        href: '/admin/organization/franchise',
        feature: 'franchise',
        perm: 'org:reports',
      },
      { label: 'Policies', href: '/admin/policies', staff: true },
      { label: 'Campuses', href: '/admin/campuses', perm: 'campuses:manage' },
      {
        label: 'Incidents',
        href: '/admin/incidents',
        feature: 'incidents',
        perm: 'incidents:report',
      },
      { label: 'Audit Log', href: '/admin/audit', perm: 'audit:read' },
      {
        label: 'Integrations',
        href: '/admin/integrations',
        feature: 'integrations',
        perm: 'integrations:manage',
      },
      {
        label: 'Requisitions',
        href: '/requisitions',
        feature: 'requisitions',
        perm: 'requisitions:request',
      },
      { label: 'Approvals', href: '/approvals', staff: true }, // os-s1
      { label: 'Approval Rules', href: '/admin/approval-rules', perm: 'approvals:manage' }, // os-s1
      { label: 'Background Tasks', href: '/admin/background-tasks', perm: 'settings:manage' }, // os-s1
      // os-s8: Inventory (Enterprise). The sub-pages are reached from the Inventory page's own tabs.
      {
        label: 'Inventory',
        href: '/inventory',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Item Catalog',
        href: '/inventory/items',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Stock Levels',
        href: '/inventory/stock',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Issue / Transfer',
        href: '/inventory/move',
        feature: 'inventory',
        perm: 'inventory:manage',
        section: 'Inventory',
      },
      {
        label: 'Receive Stock',
        href: '/inventory/receive',
        feature: 'inventory',
        perm: 'inventory:manage',
        section: 'Inventory',
      },
      {
        label: 'Purchase Orders',
        href: '/inventory/purchase-orders',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Suppliers',
        href: '/inventory/suppliers',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Asset Register',
        href: '/inventory/assets',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Asset Labels',
        href: '/inventory/labels',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Inventory Reports',
        href: '/inventory/reports',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
      {
        label: 'Inventory Settings',
        href: '/inventory/settings',
        feature: 'inventory',
        perm: 'inventory:read',
        section: 'Inventory',
      },
    ],
  },
  {
    label: 'My Account',
    items: [
      { label: 'My Account', href: '/account', everyone: true },
      // A school may share a policy with families too.
      { label: 'School Policies', href: '/admin/policies', student: true, guardian: true },
      { label: 'Change Password', href: '/account/password', everyone: true },
      { label: 'Security', href: '/security', everyone: true },
      { label: 'Connected AI Apps', href: '/account/ai-apps', everyone: true },
      { label: 'My Payslips', href: '/payroll/my', staff: true }, // os-s4
      // os-s8: staff see the equipment they hold.
      {
        label: 'My Assets',
        href: '/inventory/my-assets',
        feature: 'inventory',
        perm: 'requisitions:request',
      },
    ],
  },
];

export function visible(
  items: NavItem[],
  permissions: string[],
  roles: string[],
  features: string[],
): NavItem[] {
  const family = roles.some((r) => r === 'student' || r === 'guardian');
  const student = roles.includes('student');
  const guardian = roles.includes('guardian');
  return items.filter(
    (i) =>
      (!i.feature || features.includes(i.feature)) &&
      (i.everyone ||
        (i.staff && !family) || // os-s1
        (i.perm && permissions.includes(i.perm)) ||
        i.anyPerm?.some((p) => permissions.includes(p)) || // os-s10
        (i.family && family) ||
        (i.student && student) ||
        (i.guardian && guardian) ||
        (i.owner && roles.includes('owner'))),
  );
}
