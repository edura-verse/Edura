import { sql } from 'drizzle-orm';
import {
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { institutions, memberships } from '../../tenancy/infrastructure/schema.js';

// Tenant tables (RLS enabled in the migration). Composite foreign keys pin every row to the SAME
// institution as its membership, so a row can never point at another tenant's user.
const tenantMember = (t: { institutionId: unknown; userId: unknown }) =>
  foreignKey({
    columns: [t.institutionId as never, t.userId as never],
    foreignColumns: [memberships.institutionId, memberships.userId],
  });

/** Username login (students have no email). Unique per institution, stored lower-case. */
export const loginIdentifiers = pgTable(
  'login_identifiers',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    userId: uuid('user_id').notNull(),
    username: text('username').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('login_identifiers_tenant_username_key').on(t.institutionId, t.username),
    unique('login_identifiers_tenant_user_key').on(t.institutionId, t.userId),
    tenantMember(t),
  ],
);

export const students = pgTable(
  'students',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    userId: uuid('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.userId] }), tenantMember(t)],
);

export const guardians = pgTable(
  'guardians',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    userId: uuid('user_id').notNull(),
    phone: text('phone').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.userId] }), tenantMember(t)],
);

export const guardianLinks = pgTable(
  'guardian_links',
  {
    institutionId: uuid('institution_id').notNull(),
    guardianUserId: uuid('guardian_user_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    relationship: text('relationship').notNull().default('guardian'),
  },
  (t) => [
    primaryKey({ columns: [t.guardianUserId, t.studentUserId] }),
    foreignKey({
      columns: [t.institutionId, t.guardianUserId],
      foreignColumns: [guardians.institutionId, guardians.userId],
    }),
    foreignKey({
      columns: [t.institutionId, t.studentUserId],
      foreignColumns: [students.institutionId, students.userId],
    }),
  ],
);
