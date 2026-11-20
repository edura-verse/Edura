import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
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
import { quizQuestions } from '../../quizzes/infrastructure/schema.js';

/**
 * Every point a student has earned, one row per event. The server writes these; the browser
 * cannot. `(student, kind, ref)` is unique, so the same event can never be rewarded twice.
 * course/node/assessment only say where it was earned (for course and lesson leaderboards).
 */
export const pointEvents = pgTable(
  'point_events',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    kind: text('kind').notNull(),
    ref: text('ref').notNull(),
    points: integer('points').notNull(),
    courseId: uuid('course_id'),
    nodeId: uuid('node_id'),
    assessmentId: uuid('assessment_id'),
    note: text('note'),
    awardedBy: uuid('awarded_by'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('point_events_once').on(t.studentUserId, t.kind, t.ref),
    index('point_events_student_idx').on(t.studentUserId, t.createdAt),
    index('point_events_course_idx').on(t.courseId),
    index('point_events_assessment_idx').on(t.assessmentId),
    memberFk(t, t.studentUserId),
    check('point_events_points', sql`${t.points} between 0 and 1000`),
  ],
);

/** The days a student did something to learn, in the school's own time zone. Drives streaks. */
export const studentActivity = pgTable(
  'student_activity',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    studentUserId: uuid('student_user_id').notNull(),
    day: date('day').notNull(),
    events: integer('events').notNull().default(0),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.studentUserId, t.day] }),
    memberFk(t, t.studentUserId),
    check('student_activity_events', sql`${t.events} >= 0`),
  ],
);

/** Achievements with transparent rules: earned when `metric` reaches `threshold`. */
export const badges = pgTable(
  'badges',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    metric: text('metric').notNull(),
    threshold: integer('threshold').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('badges_tenant_id_key').on(t.institutionId, t.id),
    unique('badges_code_key').on(t.campusId, t.code),
    check(
      'badges_metric',
      sql`${t.metric} in ('lessons_completed', 'quizzes_completed', 'perfect_quizzes', 'streak_days', 'points_total', 'revisions_done')`,
    ),
    check('badges_threshold', sql`${t.threshold} >= 1`),
  ],
);

export const studentBadges = pgTable(
  'student_badges',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    studentUserId: uuid('student_user_id').notNull(),
    badgeId: uuid('badge_id').notNull(),
    awardedAt: timestamp('awarded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.studentUserId, t.badgeId] }),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.badgeId, badges),
  ],
);

/** How a student is doing on one skill (optionally within a course): answered, skipped, marks earned. */
export const skillStats = pgTable(
  'skill_stats',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    courseId: uuid('course_id'),
    skill: text('skill').notNull(),
    answered: integer('answered').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    /** Sum of the share of marks earned on each answered question (so 3.5 means 3.5 questions' worth). */
    correct: numeric('correct', { precision: 10, scale: 2 }).notNull().default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    uniqueIndex('skill_stats_key').on(
      t.studentUserId,
      sql`coalesce(${t.courseId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.skill,
    ),
    memberFk(t, t.studentUserId),
    check(
      'skill_stats_counts',
      sql`${t.answered} >= 0 and ${t.skipped} >= 0 and ${t.correct} >= 0`,
    ),
  ],
);

/** A question a student should see again, and when (SM-2 spaced repetition). */
export const reviewItems = pgTable(
  'review_items',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    questionId: uuid('question_id').notNull(),
    ease: numeric('ease', { precision: 4, scale: 2 }).notNull().default('2.5'),
    intervalDays: integer('interval_days').notNull().default(0),
    reps: integer('reps').notNull().default(0),
    lapses: integer('lapses').notNull().default(0),
    dueOn: date('due_on').notNull(),
    lastReviewedOn: date('last_reviewed_on'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('review_items_once').on(t.studentUserId, t.questionId),
    index('review_items_due_idx').on(t.studentUserId, t.dueOn),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.questionId, quizQuestions),
    check('review_items_ease', sql`${t.ease} >= 1.3`),
  ],
);
