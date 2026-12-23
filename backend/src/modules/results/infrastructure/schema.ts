import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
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
  campusDefaultCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';
import {
  academicSessions,
  classes,
  subjects,
  terms,
} from '../../academics/infrastructure/schema.js';

export const exams = pgTable(
  'exams',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    sessionId: uuid('session_id').notNull(),
    termId: uuid('term_id'),
    classId: uuid('class_id').notNull(),
    status: text('status').notNull().default('draft'),
    createdBy: uuid('created_by').notNull(),
    approvedBy: uuid('approved_by'),
    publishedBy: uuid('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    // Exams made together for several classes ("Schedule exams") share a batch id.
    batchId: uuid('batch_id'),
    // Set when the date sheet is announced: students then see it and have been notified.
    announcedAt: timestamp('announced_at', { withTimezone: true }),
    // Days with no papers inside the exam period: [{ date: 'YYYY-MM-DD', name: 'Staff training day' }].
    holidays: jsonb('holidays').notNull().default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    index('exams_batch_idx').on(t.batchId),
    unique('exams_tenant_id_key').on(t.institutionId, t.id),
    unique('exams_class_name_session_key').on(t.classId, t.sessionId, t.name),
    tenantFk(t, t.sessionId, academicSessions),
    tenantFk(t, t.termId, terms),
    tenantFk(t, t.classId, classes),
    check('exams_type', sql`${t.type} in ('monthly', 'midterm', 'final', 'annual', 'custom')`),
    check('exams_status', sql`${t.status} in ('draft', 'under_review', 'approved', 'published')`),
  ],
);

export const examPapers = pgTable(
  'exam_papers',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    examId: uuid('exam_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    maxMarks: integer('max_marks').notNull(),
    passMarks: integer('pass_marks').notNull(),
    examDate: date('exam_date'),
    // When the paper starts ('HH:MM'), how long it runs, and its format (written, oral, ...).
    startTime: text('start_time'),
    durationMin: integer('duration_min'),
    format: text('format'),
    // The paper itself, written in Edura by the teacher an administrator assigned (papers.service.ts).
    setterUserId: uuid('setter_user_id'),
    paperStatus: text('paper_status'),
    paper: jsonb('paper'),
    reviewNote: text('review_note'),
    reviewedBy: uuid('reviewed_by'),
    paperUpdatedAt: timestamp('paper_updated_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.examId, t.subjectId] }),
    memberFk(t, t.setterUserId),
    check(
      'exam_papers_paper_status',
      sql`(${t.setterUserId} is null and ${t.paperStatus} is null) or (${t.setterUserId} is not null and ${t.paperStatus} in ('draft', 'submitted', 'returned', 'approved'))`,
    ),
    tenantFk(t, t.examId, exams),
    tenantFk(t, t.subjectId, subjects),
    check('exam_papers_max', sql`${t.maxMarks} > 0`),
    check(
      'exam_papers_start_time',
      sql`${t.startTime} is null or ${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
    check(
      'exam_papers_duration',
      sql`${t.durationMin} is null or ${t.durationMin} between 5 and 600`,
    ),
    check(
      'exam_papers_format',
      sql`${t.format} is null or ${t.format} in ('written', 'oral', 'practical', 'mcq')`,
    ),
    check('exam_papers_pass', sql`${t.passMarks} >= 0 and ${t.passMarks} <= ${t.maxMarks}`),
  ],
);

export const examMarks = pgTable(
  'exam_marks',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    examId: uuid('exam_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    marks: numeric('marks', { precision: 6, scale: 2 }),
    absent: boolean('absent').notNull().default(false),
    enteredBy: uuid('entered_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.examId, t.subjectId, t.studentUserId] }),
    memberFk(t, t.studentUserId),
    check('exam_marks_nonneg', sql`${t.marks} is null or ${t.marks} >= 0`),
    index('exam_marks_student_idx').on(t.studentUserId),
  ],
);

/** A grade starts at `minPercent` (inclusive). No rows means the built-in default scale. */
export const gradeBands = pgTable(
  'grade_bands',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    minPercent: integer('min_percent').notNull(),
    grade: text('grade').notNull(),
    remark: text('remark'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('grade_bands_min_key').on(t.institutionId, t.campusId, t.minPercent).nullsNotDistinct(),
    unique('grade_bands_grade_key').on(t.institutionId, t.campusId, t.grade).nullsNotDistinct(),
    check('grade_bands_range', sql`${t.minPercent} between 0 and 100`),
  ],
);

export const teacherRemarks = pgTable(
  'teacher_remarks',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    termId: uuid('term_id'),
    category: text('category').notNull(),
    remark: text('remark').notNull(),
    authorUserId: uuid('author_user_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.sessionId, academicSessions),
    tenantFk(t, t.termId, terms),
    check(
      'teacher_remarks_category',
      sql`${t.category} in ('academic', 'behavior', 'discipline', 'participation', 'attendance', 'improvement', 'general')`,
    ),
    index('teacher_remarks_student_idx').on(t.studentUserId, t.sessionId),
  ],
);

export const commentBank = pgTable(
  'comment_bank',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    category: text('category').notNull(),
    text: text('text').notNull(),
    createdBy: uuid('created_by').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    check(
      'comment_bank_category',
      sql`${t.category} in ('positive', 'improvement', 'academic', 'behavior', 'custom')`,
    ),
  ],
);

export const aptitudeSkills = pgTable(
  'aptitude_skills',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    name: text('name').notNull(),
    maxRating: integer('max_rating').notNull().default(5),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('aptitude_skills_tenant_id_key').on(t.institutionId, t.id),
    unique('aptitude_skills_name_key').on(t.institutionId, t.campusId, t.name).nullsNotDistinct(),
    check('aptitude_skills_scale', sql`${t.maxRating} between 2 and 10`),
  ],
);

export const aptitudeRatings = pgTable(
  'aptitude_ratings',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    skillId: uuid('skill_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    termId: uuid('term_id').notNull(),
    rating: integer('rating').notNull(),
    comment: text('comment'),
    ratedBy: uuid('rated_by').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.skillId, t.studentUserId, t.termId] }),
    tenantFk(t, t.skillId, aptitudeSkills),
    tenantFk(t, t.termId, terms),
    memberFk(t, t.studentUserId),
    check('aptitude_ratings_min', sql`${t.rating} >= 1`),
  ],
);
