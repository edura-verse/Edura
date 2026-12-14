/** Code-owned permission catalog. Roles (tenant data) are made of these keys. */
export const PERMISSIONS = [
  'roles:read',
  'roles:manage',
  'members:read',
  'members:manage',
  'audit:read',
  'people:read',
  'people:manage',
  'courses:read',
  'courses:manage',
  'attendance:read',
  'attendance:mark',
  'assessments:read',
  'assessments:manage',
  // Play & Learn: read course files into games, fix and publish them (own courses unless courses:manage).
  'games:manage',
  'fees:read',
  'fees:manage',
  'academics:read',
  'academics:manage',
  'homework:manage',
  'library:read',
  'library:manage',
  'results:read',
  'results:enter',
  'results:approve',
  'results:publish',
  'results:manage',
  // Assign exam paper setters, return papers to them for changes, approve them. Owner and administrators.
  'papers:review',
  'finance:read',
  'finance:manage',
  'comms:send',
  'requisitions:request',
  'requisitions:review',
  'incidents:manage',
  'incidents:report',
  'settings:read',
  'settings:manage',
  'staffattendance:manage',
  // Create, rename and archive campuses; appoint vice administrators. Owner only by default.
  'campuses:manage',
  // Change the organization's plan and see how to pay Edura. Owner (Super Admin) only.
  'billing:manage',
  // Run live online classes (Live Meetings): invite own classes' students, host the room.
  'meetings:host',
  // Grant a staff member one face re-scan, or delete their face data. Owner (Super Admin) only.
  'faces:manage',
  // Issue, list, download and revoke letters (leaving, character, fee certificates...).
  'letters:issue',
  // Edit letter templates.
  'letters:manage',
  // API keys and webhooks (Enterprise). Owner and Institute Administrator only.
  'integrations:manage',
  // Edit Approval Rules (who must approve what, and when a request is escalated). Owner and Institute Administrator only.
  'approvals:manage',
  // os-s3: employment records, documents and the exit workflow (Standard plan and up).
  'hr:read',
  'hr:manage',
  // os-s3: approve or reject staff leave in the member's campus (leave is on every plan).
  'leave:approve',
  // os-s3: appraisal cycles, criteria, reviewers and everyone's results.
  'appraisals:manage',
  // os-s4: payroll. read = see pay and payslips of everyone; manage = set pay, run payroll; approve = approve a run.
  'payroll:read',
  'payroll:manage',
  'payroll:approve',
  // os-s5: see enquiries, the pipeline and admission reports of the campuses in your role.
  'admissions:read',
  // os-s5: add, move, decide and enrol enquiries (settings need settings:manage).
  'admissions:manage',
  // Channel providers (email, SMS, WhatsApp), message automations and emergency notices. Owner and Institute Administrator only.
  'comms:configure', // os-s6
  // os-s8: see stock, assets and purchase orders / change them (Store Keeper, administrators).
  'inventory:read',
  'inventory:manage',
  // os-s9: AI teacher suite (lesson planner, worksheets, exam builder helpers). Teachers and administrators.
  'ai:use',
  // os-s10: organization reports, campus comparison, shared library and franchise billing.
  // Super Admins (the Owner role) only; the service also checks organization_admins.
  'org:reports',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const isPermission = (key: string): key is Permission =>
  (PERMISSIONS as readonly string[]).includes(key);

/** System roles every institution gets besides Owner. They start with no permissions (own profile only). */
export const MEMBER_ROLES = [
  { key: 'teacher', name: 'Teacher' },
  { key: 'student', name: 'Student' },
  { key: 'guardian', name: 'Guardian' },
] as const;

/** What a teacher can do in every institution. Course ownership further limits it to their own courses. */
export const TEACHER_PERMISSIONS: Permission[] = [
  'courses:read',
  'attendance:read',
  'attendance:mark',
  'assessments:read',
  'assessments:manage',
  'games:manage',
  'academics:read',
  'homework:manage',
  'library:read',
  'results:read',
  'results:enter',
  'comms:send',
  'requisitions:request',
  'incidents:report',
  'meetings:host',
  'ai:use', // os-s9
];

/** Standard staff roles an institution can add in one click (GET/POST /roles/templates). */
export const ROLE_TEMPLATES: { key: string; name: string; permissions: Permission[] }[] = [
  {
    key: 'administrator',
    name: 'Administrator',
    permissions: PERMISSIONS.filter(
      (p) =>
        ![
          'roles:manage',
          'settings:manage',
          'campuses:manage',
          'billing:manage',
          'faces:manage',
          'integrations:manage',
          'approvals:manage',
          'payroll:read', // os-s4
          'payroll:manage', // os-s4
          'payroll:approve', // os-s4
          'comms:configure', // os-s6
          'org:reports', // os-s10
        ].includes(p),
    ),
  },
  {
    // Spec §4.1, D5: a vice administrator runs everything inside their campus (people, roles,
    // fees, finance) but not the organization: no campuses, no organization settings or plan.
    key: 'campus_admin',
    name: 'Campus Administrator',
    permissions: PERMISSIONS.filter(
      (p) =>
        ![
          'campuses:manage',
          'settings:manage',
          'billing:manage',
          'faces:manage',
          'integrations:manage',
          'approvals:manage',
          // os-s3: a campus runs its own leave queue; HR records and appraisals stay organization level.
          'hr:read',
          'hr:manage',
          'appraisals:manage',
          'payroll:read', // os-s4
          'payroll:manage', // os-s4
          'payroll:approve', // os-s4
          'comms:configure', // os-s6
          'org:reports', // os-s10
        ].includes(p),
    ),
  },
  {
    key: 'principal',
    name: 'Principal',
    permissions: [
      'people:read',
      'courses:read',
      'attendance:read',
      'assessments:read',
      'fees:read',
      'academics:read',
      'academics:manage',
      'results:read',
      'results:approve',
      'results:publish',
      'finance:read',
      'comms:send',
      'requisitions:request',
      'requisitions:review',
      'incidents:manage',
      'incidents:report',
      'settings:read',
      'audit:read',
      'library:read',
      'letters:issue',
    ],
  },
  {
    key: 'accountant',
    name: 'Accountant',
    permissions: [
      'people:read',
      'fees:read',
      'fees:manage',
      'finance:read',
      'finance:manage',
      'requisitions:request',
      'payroll:read', // os-s4
      'payroll:manage', // os-s4
    ],
  },
  {
    // os-s3: HR officer (employment records, leave, appraisals, HR letters).
    key: 'hr',
    name: 'HR Manager',
    permissions: [
      'people:read',
      'hr:read',
      'hr:manage',
      'leave:approve',
      'appraisals:manage',
      'letters:issue',
      'staffattendance:manage',
      'requisitions:request',
    ],
  },
  {
    key: 'librarian',
    name: 'Librarian',
    permissions: ['people:read', 'library:read', 'library:manage', 'requisitions:request'],
  },
  {
    // os-s5: runs the admission desk. Enrolling creates the pending student and guardian itself, so
    // the officer needs no people permission.
    key: 'admission_officer',
    name: 'Admission Officer',
    permissions: ['admissions:read', 'admissions:manage', 'academics:read', 'requisitions:request'],
  },
  {
    // os-s8
    key: 'store_keeper',
    name: 'Store Keeper',
    permissions: ['people:read', 'inventory:read', 'inventory:manage', 'requisitions:request'],
  },
];

/**
 * Runs one institute of an organization: everything the Owner can, except the organization's plan
 * and payments (billing:manage stays with the Super Admins). Appointed by a Super Admin; org-wide
 * inside its institute. Not a one-click template: only Super Admins hand it out.
 */
export const INSTITUTE_ADMIN = {
  key: 'institute_admin',
  name: 'Institute Administrator',
  permissions: PERMISSIONS.filter((p) => p !== 'billing:manage' && p !== 'org:reports'), // os-s10
  requiresMfa: true,
};
