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
  'academics:read',
  'homework:manage',
  'library:read',
  'results:read',
  'results:enter',
  'comms:send',
  'requisitions:request',
  'incidents:report',
];

/** Standard staff roles an institution can add in one click (GET/POST /roles/templates). */
export const ROLE_TEMPLATES: { key: string; name: string; permissions: Permission[] }[] = [
  {
    key: 'administrator',
    name: 'School Administrator',
    permissions: PERMISSIONS.filter(
      (p) => !['roles:manage', 'settings:manage', 'campuses:manage'].includes(p),
    ),
  },
  {
    // Spec §4.1, D5: a vice administrator runs everything inside their campus (people, roles,
    // fees, finance) but not the organization: no campuses, no organization settings or plan.
    key: 'campus_admin',
    name: 'Campus Administrator',
    permissions: PERMISSIONS.filter((p) => !['campuses:manage', 'settings:manage'].includes(p)),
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
    ],
  },
  {
    key: 'librarian',
    name: 'Librarian',
    permissions: ['people:read', 'library:read', 'library:manage', 'requisitions:request'],
  },
];
