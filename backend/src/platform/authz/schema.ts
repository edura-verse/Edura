import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { institutions, memberships } from '../../modules/tenancy/infrastructure/schema.js';
import { campusDefaultCol, campusFk } from '../db/columns.js';

export const roles = pgTable(
  'roles',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    campusId: campusDefaultCol(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    isSystem: boolean('is_system').notNull().default(false),
    // Holders of this role must complete MFA before any permission-protected route.
    requiresMfa: boolean('requires_mfa').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    unique('roles_tenant_id_key').on(t.institutionId, t.id),
    unique('roles_tenant_key_key').on(t.institutionId, t.key),
  ],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    institutionId: uuid('institution_id').notNull(),
    roleId: uuid('role_id').notNull(),
    permissionKey: text('permission_key').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.permissionKey] }),
    foreignKey({
      columns: [t.institutionId, t.roleId],
      foreignColumns: [roles.institutionId, roles.id],
    }).onDelete('cascade'),
  ],
);

export const membershipRoles = pgTable(
  'membership_roles',
  {
    institutionId: uuid('institution_id').notNull(),
    membershipId: uuid('membership_id').notNull(),
    roleId: uuid('role_id').notNull(),
    // NULL = the role applies across the whole organization; set = only inside that campus.
    campusId: uuid('campus_id'),
  },
  (t) => [
    // The same role may be held org-wide (NULL) or in several campuses: one row per scope.
    unique('membership_roles_scope_key')
      .on(t.membershipId, t.roleId, t.campusId)
      .nullsNotDistinct(),
    foreignKey({
      columns: [t.institutionId, t.membershipId],
      foreignColumns: [memberships.institutionId, memberships.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.institutionId, t.roleId],
      foreignColumns: [roles.institutionId, roles.id],
    }).onDelete('cascade'),
    campusFk(t),
  ],
);
