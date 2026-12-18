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
import { campusCol, campusFk } from '../../../platform/db/columns.js';
import { classes, subjects } from '../../academics/infrastructure/schema.js';
import { students } from '../../people/infrastructure/schema.js';
import { institutions, memberships } from '../../tenancy/infrastructure/schema.js';

/** A subject taught to one class: the one record people manage (subjects follow from it). Tenant table (RLS in the migration). */
export const courses = pgTable(
  'courses',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    campusId: campusCol(),
    id: uuid('id').notNull().default(sql`uuidv7()`),
    name: text('name').notNull(),
    code: text('code'),
    teacherUserId: uuid('teacher_user_id'),
    // The class the course is taught to. Required for new courses (API); older ones may have none.
    classId: uuid('class_id'),
    // The subject this course teaches: what exams, marks and report cards are kept under. Set by
    // the database from the course's name (found or made in the course's campus), never by hand.
    subjectId: uuid('subject_id'),
    // Other teachers in the campus may browse this course's lessons and copy them (course library).
    libraryShared: boolean('library_shared').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('courses_tenant_id_key').on(t.institutionId, t.id),
    foreignKey({
      columns: [t.institutionId, t.teacherUserId],
      foreignColumns: [memberships.institutionId, memberships.userId],
    }),
    foreignKey({
      columns: [t.institutionId, t.classId],
      foreignColumns: [classes.institutionId, classes.id],
    }),
    foreignKey({
      columns: [t.institutionId, t.subjectId],
      foreignColumns: [subjects.institutionId, subjects.id],
    }),
  ],
);

export const enrollments = pgTable(
  'enrollments',
  {
    institutionId: uuid('institution_id').notNull(),
    campusId: campusCol(),
    courseId: uuid('course_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.courseId, t.studentUserId] }),
    foreignKey({
      columns: [t.institutionId, t.courseId],
      foreignColumns: [courses.institutionId, courses.id],
    }),
    foreignKey({
      columns: [t.institutionId, t.studentUserId],
      foreignColumns: [students.institutionId, students.userId],
    }),
  ],
);
