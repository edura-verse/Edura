/** Code-owned permission catalog. Roles (tenant data) are made of these keys. */
export const PERMISSIONS = [
  'roles:read',
  'roles:manage',
  'members:read',
  'members:manage',
  'audit:read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const isPermission = (key: string): key is Permission =>
  (PERMISSIONS as readonly string[]).includes(key);
