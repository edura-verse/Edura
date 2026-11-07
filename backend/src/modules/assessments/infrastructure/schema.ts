import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { campusCol, campusFk } from '../../../platform/db/columns.js';
import { courses, enrollments } from '../../courses/infrastructure/schema.js';

export const assessments = pgTable(
  'assessments',
  {
    institutionId: uuid('institution_id').notNull(),
    campusId: campusCol(),
    id: uuid('id').notNull().default(sql`uuidv7()`),
    courseId: uuid('course_id').notNull(),
    title: text('title').notNull(),
    kind: text('kind').notNull(),
    totalMarks: integer('total_marks').notNull(),
    dueOn: date('due_on'),
    // Students and guardians see marks only after the teacher publishes.
    published: boolean('published').notNull().default(false),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('assessments_tenant_id_key').on(t.institutionId, t.id),
    check('assessments_kind_valid', sql`${t.kind} in ('assignment', 'quiz', 'test', 'exam')`),
    check('assessments_total_positive', sql`${t.totalMarks} > 0`),
    foreignKey({
      columns: [t.institutionId, t.courseId],
      foreignColumns: [courses.institutionId, courses.id],
    }),
  ],
);

export const results = pgTable(
  'results',
  {
    institutionId: uuid('institution_id').notNull(),
    campusId: campusCol(),
    assessmentId: uuid('assessment_id').notNull(),
    courseId: uuid('course_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    marks: numeric('marks', { precision: 7, scale: 2 }),
    remarks: text('remarks'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.assessmentId, t.studentUserId] }),
    check('results_marks_nonnegative', sql`${t.marks} is null or ${t.marks} >= 0`),
    foreignKey({
      columns: [t.institutionId, t.assessmentId],
      foreignColumns: [assessments.institutionId, assessments.id],
    }),
    foreignKey({
      columns: [t.courseId, t.studentUserId],
      foreignColumns: [enrollments.courseId, enrollments.studentUserId],
    }),
  ],
);
