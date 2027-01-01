import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';
import { academicSessions, classes, subjects } from '../../academics/infrastructure/schema.js';
import { institutions, memberships } from '../../tenancy/infrastructure/schema.js';

// Tenant tables (RLS enabled in the migration). Composite foreign keys pin every row to the SAME
// institution as its membership, so a row can never point at another tenant's user.
const tenantMember = (t: { institutionId: unknown; userId: unknown }) =>
  foreignKey({
    columns: [t.institutionId as never, t.userId as never],
    foreignColumns: [memberships.institutionId, memberships.userId],
  });

/**
 * "The email (or number) the school typed for me is wrong": sent by the person at first sign-in,
 * decided by the Super Admin. The value is sealed like every contact value.
 */
export const contactChangeRequests = pgTable(
  'contact_change_requests',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    field: text('field').notNull(),
    value: text('value').notNull(),
    status: text('status').notNull().default('pending'),
    createdAt: createdAt(),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    memberFk(t, t.userId),
    check('contact_change_requests_field', sql`${t.field} in ('email', 'phone')`),
    check(
      'contact_change_requests_status',
      sql`${t.status} in ('pending', 'approved', 'rejected')`,
    ),
    check('contact_change_requests_sealed', sql`${t.value} like 'v1.%'`),
    uniqueIndex('contact_change_requests_one_pending')
      .on(t.institutionId, t.userId, t.field)
      .where(sql`${t.status} = 'pending'`),
  ],
);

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
    /** Set when the student was enrolled free during the trial (migration 0080): owed for after it. */
    freeTrialAt: timestamp('free_trial_at', { withTimezone: true }),
    /** Values of the school's custom fields, keyed by field key (validated in domain/custom-fields.ts). */
    custom: jsonb('custom').notNull().default(sql`'{}'::jsonb`),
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
    /** Monthly salary in paisa; shown only to people who manage staff. */
    salaryMinor: integer('salary_minor'),
    /** What they specialise in, in their own words (e.g. "Physics, O-level"). */
    specialization: text('specialization'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /** Values of the school's custom fields, keyed by field key (validated in domain/custom-fields.ts). */
    custom: jsonb('custom').notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.userId] }),
    tenantMember(t),
    unique('staff_profiles_tenant_employee_key').on(t.institutionId, t.employeeId),
    check('staff_profiles_salary', sql`${t.salaryMinor} is null or ${t.salaryMinor} >= 0`),
  ],
);

/** A school's own extra fields on the student and staff forms. Organization level, no campus. */
export const customFields = pgTable(
  'custom_fields',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    audience: text('audience').notNull(), // 'student' | 'staff'
    key: text('key').notNull(),
    label: text('label').notNull(),
    type: text('type').notNull(), // text | number | date | boolean | choice
    options: text('options').array().notNull().default(sql`'{}'`),
    /** What the type allows: a date's range, a number's limits, a text's length (migration 0081). */
    settings: jsonb('settings').notNull().default(sql`'{}'::jsonb`),
    required: boolean('required').notNull().default(false),
    position: smallint('position').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [unique('custom_fields_key').on(t.institutionId, t.audience, t.key)],
);

/** The subjects a staff member teaches (or will teach). Org only: they may work at several campuses. */
export const staffSubjects = pgTable(
  'staff_subjects',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    userId: uuid('user_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.userId, t.subjectId] }),
    tenantMember(t),
    foreignKey({
      columns: [t.institutionId, t.subjectId],
      foreignColumns: [subjects.institutionId, subjects.id],
    }).onDelete('cascade'),
  ],
);

export const guardians = pgTable(
  'guardians',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    userId: uuid('user_id').notNull(),
    // Optional: a parent made by a bulk upload has no phone yet (spec 2026-12-15 §2.1).
    phone: text('phone'),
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

/** What staff write down about a student. Visible only to people who manage people (and via RLS, in this campus). */
export const studentNotes = pgTable(
  'student_notes',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    authorUserId: uuid('author_user_id').notNull(),
    category: text('category').notNull().default('general'),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    memberFk(t, t.studentUserId),
    memberFk(t, t.authorUserId),
    check(
      'student_notes_category',
      sql`${t.category} in ('general', 'behaviour', 'health', 'achievement')`,
    ),
  ],
);
