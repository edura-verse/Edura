import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { campusCol, campusFk, tenantFk } from '../../../platform/db/columns.js';
import { academicSessions, classes } from '../../academics/infrastructure/schema.js';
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
    campusId: campusCol(),
    userId: uuid('user_id').notNull(),
    admissionNo: text('admission_no'),
    gender: text('gender'),
    dateOfBirth: date('date_of_birth'),
    phone: text('phone'),
    address: text('address'),
    emergencyName: text('emergency_name'),
    emergencyPhone: text('emergency_phone'),
    // Chosen on the Add student form; a database trigger enrols the student here on activation
    // (migration 0018) and then clears these.
    placementSessionId: uuid('placement_session_id'),
    placementClassId: uuid('placement_class_id'),
    placementRollNo: text('placement_roll_no'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.institutionId, t.userId] }),
    tenantMember(t),
    unique('students_tenant_admission_key').on(t.institutionId, t.campusId, t.admissionNo),
    tenantFk(t, t.placementSessionId, academicSessions),
    tenantFk(t, t.placementClassId, classes),
    check(
      'students_gender',
      sql`${t.gender} is null or ${t.gender} in ('male', 'female', 'other')`,
    ),
  ],
);

/** Employment details for anyone on staff (teachers, accountants, librarians, ...). */
export const staffProfiles = pgTable(
  'staff_profiles',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    userId: uuid('user_id').notNull(),
    employeeId: text('employee_id'),
    designation: text('designation'),
    department: text('department'),
    phone: text('phone'),
    qualifications: text('qualifications'),
    joinedOn: date('joined_on'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.userId] }),
    tenantMember(t),
    unique('staff_profiles_tenant_employee_key').on(t.institutionId, t.employeeId),
  ],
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
