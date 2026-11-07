import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { campusCol, campusFk } from '../../../platform/db/columns.js';
import { courses, enrollments } from '../../courses/infrastructure/schema.js';

export const attendance = pgTable(
  'attendance',
  {
    institutionId: uuid('institution_id').notNull(),
    campusId: campusCol(),
    courseId: uuid('course_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    onDate: date('on_date').notNull(),
    status: text('status').notNull(),
    markedBy: uuid('marked_by').notNull(),
    markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.courseId, t.studentUserId, t.onDate] }),
    check('attendance_status_valid', sql`${t.status} in ('present', 'absent', 'late', 'leave')`),
    foreignKey({
      columns: [t.institutionId, t.courseId],
      foreignColumns: [courses.institutionId, courses.id],
    }),
    // Only students enrolled in the course can have attendance for it.
    foreignKey({
      columns: [t.courseId, t.studentUserId],
      foreignColumns: [enrollments.courseId, enrollments.studentUserId],
    }),
  ],
);
