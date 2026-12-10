// Early Literacy was removed from Edura on 2026-12-10. The tables stay so saved results are kept
// (and no migration drops them); nothing reads or writes them any more.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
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

/** A teacher gives an activity at a level to some students, optionally by a date. */
export const literacyAssignments = pgTable(
  'literacy_assignments',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    activity: text('activity').notNull(),
    level: integer('level').notNull(),
    dueOn: date('due_on'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('literacy_assignments_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.createdBy),
    check('literacy_assignments_level', sql`${t.level} between 1 and 3`),
    check('literacy_assignments_activity', sql`length(${t.activity}) between 1 and 30`),
  ],
);
export const literacyAssignees = pgTable(
  'literacy_assignees',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    assignmentId: uuid('assignment_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.assignmentId, t.studentUserId] }),
    tenantFk(t, t.assignmentId, literacyAssignments),
    memberFk(t, t.studentUserId),
  ],
);

/**
 * One go at an activity. `questions` holds the generated questions WITH their solutions and is
 * never sent to the child; `answers` is filled once, when the child finishes.
 */
export const literacySessions = pgTable(
  'literacy_sessions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    assignmentId: uuid('assignment_id'),
    activity: text('activity').notNull(),
    level: integer('level').notNull(),
    seed: integer('seed').notNull(),
    questions: jsonb('questions').notNull(),
    answers: jsonb('answers'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    score: integer('score'),
    total: integer('total').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    index('literacy_sessions_student_idx').on(t.studentUserId, t.activity, t.level),
    index('literacy_sessions_assignment_idx').on(t.assignmentId),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.assignmentId, literacyAssignments),
    check(
      'literacy_sessions_score',
      sql`(${t.score} is null) = (${t.completedAt} is null) and (${t.score} is null or ${t.score} between 0 and ${t.total})`,
    ),
  ],
);
