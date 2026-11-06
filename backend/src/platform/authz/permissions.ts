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
];
