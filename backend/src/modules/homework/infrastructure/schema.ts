import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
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
import { classes, subjects } from '../../academics/infrastructure/schema.js';

export const homework = pgTable(
  'homework',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    classId: uuid('class_id').notNull(),
    subjectId: uuid('subject_id'),
    title: text('title').notNull(),
    instructions: text('instructions'),
    dueOn: date('due_on').notNull(),
    maxMarks: numeric('max_marks', { precision: 6, scale: 2 }),
    /** A link or file reference; file upload storage is not enabled yet. */
    attachmentRef: text('attachment_ref'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('homework_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.classId, classes),
    tenantFk(t, t.subjectId, subjects),
    index('homework_class_due_idx').on(t.classId, t.dueOn),
  ],
);

export const homeworkSubmissions = pgTable(
  'homework_submissions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    homeworkId: uuid('homework_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    answer: text('answer'),
    attachmentRef: text('attachment_ref'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    isLate: boolean('is_late').notNull().default(false),
    marks: numeric('marks', { precision: 6, scale: 2 }),
    feedback: text('feedback'),
    gradedBy: uuid('graded_by'),
    gradedAt: timestamp('graded_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.homeworkId, t.studentUserId] }),
    tenantFk(t, t.homeworkId, homework),
    memberFk(t, t.studentUserId),
    check('homework_submissions_marks', sql`${t.marks} is null or ${t.marks} >= 0`),
  ],
);
