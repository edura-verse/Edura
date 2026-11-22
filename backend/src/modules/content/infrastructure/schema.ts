import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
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
import { assessments } from '../../assessments/infrastructure/schema.js';
import { courses } from '../../courses/infrastructure/schema.js';
import { files } from '../../files/infrastructure/schema.js';

/**
 * A course's outline: chapter > section > lesson. A node is visible to students when it and every
 * node above it is published and its `visible_from` (if any) has passed (SQL function
 * content_node_visible).
 */
export const contentNodes = pgTable(
  'content_nodes',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    courseId: uuid('course_id').notNull(),
    parentId: uuid('parent_id'),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    /** What this lesson teaches; weak skills point students to lessons tagged with them. */
    skill: text('skill'),
    position: integer('position').notNull().default(0),
    status: text('status').notNull().default('draft'),
    visibleFrom: timestamp('visible_from', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('content_nodes_tenant_id_key').on(t.institutionId, t.id),
    index('content_nodes_course_idx').on(t.courseId, t.parentId, t.position),
    tenantFk(t, t.courseId, courses),
    foreignKey({ columns: [t.institutionId, t.parentId], foreignColumns: [t.institutionId, t.id] }),
    check('content_nodes_kind', sql`${t.kind} in ('chapter', 'section', 'lesson')`),
    check('content_nodes_status', sql`${t.status} in ('draft', 'published')`),
    check('content_nodes_position', sql`${t.position} >= 0`),
  ],
);

/** The learning components of a lesson, in order: text, media, a link, or a quiz. */
export const lessonBlocks = pgTable(
  'lesson_blocks',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    nodeId: uuid('node_id').notNull(),
    position: integer('position').notNull(),
    kind: text('kind').notNull(),
    /** The text, or the address for a link. */
    body: text('body'),
    caption: text('caption'),
    fileId: uuid('file_id'),
    assessmentId: uuid('assessment_id'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    index('lesson_blocks_node_idx').on(t.nodeId, t.position),
    tenantFk(t, t.nodeId, contentNodes),
    tenantFk(t, t.fileId, files),
    tenantFk(t, t.assessmentId, assessments),
    check(
      'lesson_blocks_shape',
      sql`(${t.kind} in ('text', 'link') and ${t.body} is not null)
        or (${t.kind} in ('image', 'audio', 'pdf') and ${t.fileId} is not null)
        or (${t.kind} = 'quiz' and ${t.assessmentId} is not null)`,
    ),
  ],
);

/** A student's progress through one lesson. `seconds` only grows through server-checked pings. */
export const lessonProgress = pgTable(
  'lesson_progress',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    studentUserId: uuid('student_user_id').notNull(),
    nodeId: uuid('node_id').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    seconds: integer('seconds').notNull().default(0),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.studentUserId, t.nodeId] }),
    index('lesson_progress_node_idx').on(t.nodeId),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.nodeId, contentNodes),
    check('lesson_progress_seconds', sql`${t.seconds} >= 0`),
  ],
);
