import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
import { courses } from '../../courses/infrastructure/schema.js';

/**
 * The class names that have Play & Learn in a campus ("Playgroup", "Class 1"...). Names, not class
 * rows, so a choice carries over to every section and to next year's classes. None = every class.
 */
export const gameClassNames = pgTable(
  'game_class_names',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    name: text('name').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.campusId, t.name] }),
    check('game_class_names_name', sql`length(${t.name}) between 1 and 200`),
  ],
);

/** A topic of a course's games (a main heading of the teacher's file). Students see it once published. */
export const gameTopics = pgTable(
  'game_topics',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    courseId: uuid('course_id').notNull(),
    title: text('title').notNull(),
    position: integer('position').notNull().default(0),
    status: text('status').notNull().default('draft'),
    sourceName: text('source_name'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('game_topics_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.courseId, courses),
    memberFk(t, t.createdBy),
    index('game_topics_course_idx').on(t.courseId, t.position),
    check('game_topics_status', sql`${t.status} in ('draft', 'published', 'archived')`),
    check('game_topics_title', sql`length(${t.title}) between 1 and 200`),
  ],
);

/** A level of a topic (a sub-heading). Archived levels keep students' past plays valid. */
export const gameLevels = pgTable(
  'game_levels',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    topicId: uuid('topic_id').notNull(),
    title: text('title').notNull(),
    position: integer('position').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('game_levels_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.topicId, gameTopics),
    index('game_levels_topic_idx').on(t.topicId, t.position),
    check('game_levels_title', sql`length(${t.title}) between 1 and 200`),
  ],
);

/** One question source: a pair, gap sentence, group, sequence or spelling word. */
export const gameItems = pgTable(
  'game_items',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    levelId: uuid('level_id').notNull(),
    kind: text('kind').notNull(),
    body: jsonb('body').notNull(),
    sourceText: text('source_text'),
    origin: text('origin').notNull().default('extracted'),
    position: integer('position').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('game_items_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.levelId, gameLevels),
    index('game_items_level_idx').on(t.levelId, t.position),
    check('game_items_kind', sql`${t.kind} in ('pair', 'gap', 'group', 'sequence', 'word')`),
    check('game_items_origin', sql`${t.origin} in ('extracted', 'manual')`),
  ],
);

/**
 * One go at a game on a level, or at the topic quiz (level_id null, game 'quiz_final').
 * `rounds` holds the answers and is never sent; `results` fills in round by round.
 */
export const gamePlays = pgTable(
  'game_plays',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    topicId: uuid('topic_id').notNull(),
    levelId: uuid('level_id'),
    game: text('game').notNull(),
    seed: integer('seed').notNull(),
    rounds: jsonb('rounds').notNull(),
    results: jsonb('results').notNull().default(sql`'[]'::jsonb`),
    score: integer('score'),
    total: integer('total'),
    percent: integer('percent'),
    perLevel: jsonb('per_level'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.topicId, gameTopics),
    tenantFk(t, t.levelId, gameLevels),
    index('game_plays_student_idx').on(t.studentUserId, t.topicId),
    check(
      'game_plays_done',
      sql`(${t.completedAt} is null) = (${t.percent} is null) and (${t.percent} is null or ${t.percent} between 0 and 100)`,
    ),
  ],
);

/** Where a student stands on a level: best score, when cleared, and whether the quiz sent them back. */
export const gameLevelProgress = pgTable(
  'game_level_progress',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    studentUserId: uuid('student_user_id').notNull(),
    levelId: uuid('level_id').notNull(),
    bestPercent: integer('best_percent').notNull().default(0),
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
    needsPractice: boolean('needs_practice').notNull().default(false),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.studentUserId, t.levelId] }),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.levelId, gameLevels),
    check('game_level_progress_best', sql`${t.bestPercent} between 0 and 100`),
  ],
);
