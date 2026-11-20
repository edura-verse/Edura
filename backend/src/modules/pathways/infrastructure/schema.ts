import { sql } from 'drizzle-orm';
import {
  check,
  integer,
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
import { courses } from '../../courses/infrastructure/schema.js';
import { files } from '../../files/infrastructure/schema.js';

/** An ordered path through several courses, assigned to students, with progress and a certificate. */
export const pathways = pgTable(
  'pathways',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    title: text('title').notNull(),
    description: text('description'),
    status: text('status').notNull().default('draft'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('pathways_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.createdBy),
    check('pathways_status', sql`${t.status} in ('draft', 'published')`),
  ],
);

export const pathwayCourses = pgTable(
  'pathway_courses',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    pathwayId: uuid('pathway_id').notNull(),
    courseId: uuid('course_id').notNull(),
    position: integer('position').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.pathwayId, t.courseId] }),
    tenantFk(t, t.pathwayId, pathways),
    tenantFk(t, t.courseId, courses),
  ],
);

export const pathwayStudents = pgTable(
  'pathway_students',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    pathwayId: uuid('pathway_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    assignedBy: uuid('assigned_by').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.pathwayId, t.studentUserId] }),
    tenantFk(t, t.pathwayId, pathways),
    memberFk(t, t.studentUserId),
  ],
);

/** Extra material for a pathway: a link or an uploaded file. */
export const pathwayResources = pgTable(
  'pathway_resources',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    pathwayId: uuid('pathway_id').notNull(),
    title: text('title').notNull(),
    url: text('url'),
    fileId: uuid('file_id'),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.pathwayId, pathways),
    tenantFk(t, t.fileId, files),
    check('pathway_resources_one', sql`(${t.url} is null) <> (${t.fileId} is null)`),
  ],
);

export const pathwayCertificates = pgTable(
  'pathway_certificates',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    pathwayId: uuid('pathway_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    serial: text('serial').notNull(),
    gradePercent: numeric('grade_percent', { precision: 5, scale: 2 }),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('pathway_certificates_one').on(t.pathwayId, t.studentUserId),
    unique('pathway_certificates_serial').on(t.serial),
    tenantFk(t, t.pathwayId, pathways),
    memberFk(t, t.studentUserId),
  ],
);
