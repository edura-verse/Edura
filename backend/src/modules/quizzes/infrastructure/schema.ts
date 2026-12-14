import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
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
import { subjects } from '../../academics/infrastructure/schema.js';
import { assessments } from '../../assessments/infrastructure/schema.js';
import { files } from '../../files/infrastructure/schema.js';

/**
 * Settings of an online quiz. A quiz IS an assessment (kind quiz or test): the assessment keeps the
 * course, title, total marks, results and the publish step; this row adds how it is taken.
 * Tenant + campus tables (RLS in the migration).
 */
export const quizzes = pgTable(
  'quizzes',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    assessmentId: uuid('assessment_id').notNull(),
    /** draft: only the teacher sees it; live: students can attempt; closed: no new attempts. */
    status: text('status').notNull().default('draft'),
    instructions: text('instructions'),
    opensAt: timestamp('opens_at', { withTimezone: true }),
    closesAt: timestamp('closes_at', { withTimezone: true }),
    durationMinutes: integer('duration_minutes'),
    maxAttempts: integer('max_attempts').notNull().default(1),
    shuffleQuestions: boolean('shuffle_questions').notNull().default(false),
    shuffleOptions: boolean('shuffle_options').notNull().default(false),
    /** Which attempt counts when a student tries more than once. */
    scoring: text('scoring').notNull().default('highest'),
    /** Show correct answers and explanations to students once the results are published. */
    showAnswers: boolean('show_answers').notNull().default(false),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('quizzes_tenant_id_key').on(t.institutionId, t.id),
    unique('quizzes_assessment_key').on(t.institutionId, t.assessmentId),
    tenantFk(t, t.assessmentId, assessments),
    check('quizzes_status', sql`${t.status} in ('draft', 'live', 'closed')`),
    check('quizzes_scoring', sql`${t.scoring} in ('highest', 'latest', 'first')`),
    check(
      'quizzes_duration',
      sql`${t.durationMinutes} is null or ${t.durationMinutes} between 1 and 600`,
    ),
    check('quizzes_attempts', sql`${t.maxAttempts} between 1 and 20`),
    check(
      'quizzes_window',
      sql`${t.opensAt} is null or ${t.closesAt} is null or ${t.closesAt} > ${t.opensAt}`,
    ),
  ],
);

/**
 * A question inside a quiz. It is a snapshot: copying from the question bank never links back, so
 * editing the bank never changes a quiz students have already taken. `parentId` points at a
 * `passage` question the row belongs to (reading comprehension).
 */
export const quizQuestions = pgTable(
  'quiz_questions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    quizId: uuid('quiz_id').notNull(),
    parentId: uuid('parent_id'),
    position: integer('position').notNull(),
    type: text('type').notNull(),
    prompt: text('prompt').notNull(),
    /** Type-specific content including the solution; validated by the question-type registry. */
    body: jsonb('body').notNull(),
    points: integer('points').notNull(),
    explanation: text('explanation'),
    sourceBankId: uuid('source_bank_id'),
    /** An image or audio clip shown with the question (the background of a drawing question). */
    mediaFileId: uuid('media_file_id'),
    /** What the question practises; feeds the student's mastery of that skill. */
    skill: text('skill'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('quiz_questions_tenant_id_key').on(t.institutionId, t.id),
    unique('quiz_questions_position_key').on(t.quizId, t.position),
    tenantFk(t, t.quizId, quizzes),
    tenantFk(t, t.mediaFileId, files),
    foreignKey({
      columns: [t.institutionId, t.parentId],
      foreignColumns: [t.institutionId, t.id],
    }),
    check('quiz_questions_points', sql`${t.points} between 0 and 100`),
    check('quiz_questions_position', sql`${t.position} >= 0`),
    check('quiz_questions_parent', sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`),
    check('quiz_questions_type', sql`length(${t.type}) between 1 and 30`),
  ],
);

/** Optional restriction of a quiz to selected students (no rows = the whole course). */
export const quizAssignees = pgTable(
  'quiz_assignees',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    quizId: uuid('quiz_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.quizId, t.studentUserId] }),
    tenantFk(t, t.quizId, quizzes),
    memberFk(t, t.studentUserId),
  ],
);

/** One try at a quiz. The server decides every time and score; the client sends only answers. */
export const quizAttempts = pgTable(
  'quiz_attempts',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    quizId: uuid('quiz_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    attemptNo: integer('attempt_no').notNull(),
    /** in_progress, submitted (waiting for the teacher on some answers) or graded (fully marked). */
    status: text('status').notNull().default('in_progress'),
    /** Drives this attempt's shuffles; stored so reloading shows the same order. */
    seed: integer('seed').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    /** Null when the quiz has neither a duration nor a closing time. */
    dueAt: timestamp('due_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** student (pressed submit) or timeout (time ran out or the window closed). */
    submitReason: text('submit_reason'),
    score: numeric('score', { precision: 7, scale: 2 }),
    pendingManual: integer('pending_manual').notNull().default(0),
    feedback: text('feedback'),
    gradedBy: uuid('graded_by'),
    gradedAt: timestamp('graded_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('quiz_attempts_tenant_id_key').on(t.institutionId, t.id),
    unique('quiz_attempts_no_key').on(t.quizId, t.studentUserId, t.attemptNo),
    // Two simultaneous "start" clicks cannot create two open attempts.
    uniqueIndex('quiz_attempts_one_open')
      .on(t.quizId, t.studentUserId)
      .where(sql`${t.status} = 'in_progress'`),
    index('quiz_attempts_quiz_idx').on(t.quizId, t.status),
    index('quiz_attempts_student_idx').on(t.studentUserId, t.quizId),
    tenantFk(t, t.quizId, quizzes),
    memberFk(t, t.studentUserId),
    check('quiz_attempts_status', sql`${t.status} in ('in_progress', 'submitted', 'graded')`),
    check(
      'quiz_attempts_reason',
      sql`${t.submitReason} is null or ${t.submitReason} in ('student', 'timeout')`,
    ),
    check('quiz_attempts_no', sql`${t.attemptNo} >= 1`),
    check('quiz_attempts_score', sql`${t.score} is null or ${t.score} >= 0`),
    check('quiz_attempts_pending', sql`${t.pendingManual} >= 0`),
    check(
      'quiz_attempts_submitted',
      sql`(${t.status} = 'in_progress') = (${t.submittedAt} is null)`,
    ),
  ],
);

/** A student's answer to one question, and the marks it earned. */
export const quizAnswers = pgTable(
  'quiz_answers',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    attemptId: uuid('attempt_id').notNull(),
    questionId: uuid('question_id').notNull(),
    answer: jsonb('answer').notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
    /** Null until marked (automatically at submit, or by the teacher). */
    points: numeric('points', { precision: 6, scale: 2 }),
    autoMarked: boolean('auto_marked').notNull().default(false),
    feedback: text('feedback'),
    markedBy: uuid('marked_by'),
    markedAt: timestamp('marked_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.attemptId, t.questionId] }),
    index('quiz_answers_question_idx').on(t.questionId),
    tenantFk(t, t.attemptId, quizAttempts),
    tenantFk(t, t.questionId, quizQuestions),
    check('quiz_answers_points', sql`${t.points} is null or ${t.points} >= 0`),
  ],
);

/** Reusable questions teachers keep to build quizzes from. Copied into a quiz, never linked. */
export const questionBank = pgTable(
  'question_bank',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    ownerUserId: uuid('owner_user_id').notNull(),
    subjectId: uuid('subject_id'),
    type: text('type').notNull(),
    prompt: text('prompt').notNull(),
    body: jsonb('body').notNull(),
    points: integer('points').notNull().default(1),
    explanation: text('explanation'),
    mediaFileId: uuid('media_file_id'),
    skill: text('skill'),
    /** os-s9: easy | medium | hard, for pulling a balanced paper from the bank. Null = not rated. */
    difficulty: text('difficulty'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    archived: boolean('archived').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('question_bank_tenant_id_key').on(t.institutionId, t.id),
    index('question_bank_subject_idx').on(t.subjectId, t.type),
    tenantFk(t, t.subjectId, subjects),
    tenantFk(t, t.mediaFileId, files),
    memberFk(t, t.ownerUserId),
    check('question_bank_points', sql`${t.points} between 1 and 100`),
    check(
      'question_bank_difficulty',
      sql`${t.difficulty} is null or ${t.difficulty} in ('easy', 'medium', 'hard')`,
    ),
    check('question_bank_type', sql`length(${t.type}) between 1 and 30`),
  ],
);
