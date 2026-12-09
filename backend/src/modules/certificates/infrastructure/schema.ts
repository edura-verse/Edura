import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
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
import { classes } from '../../academics/infrastructure/schema.js';
import { files } from '../../files/infrastructure/schema.js';

/** A school's own certificate: an uploaded blank background with the text placed on it. */
export const certificateDesigns = pgTable(
  'certificate_designs',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    name: text('name').notNull(),
    fileId: uuid('file_id').notNull(),
    orientation: text('orientation').notNull(),
    /** Where each text goes: { name, title, body, date, serial, signature } -> { x, y, size, color } | null. */
    fields: jsonb('fields').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('certificate_designs_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.fileId, files),
    memberFk(t, t.createdBy),
    check('certificate_designs_orientation', sql`${t.orientation} in ('landscape', 'portrait')`),
  ],
);

/** A certificate given to one student, printed from a built-in template or the school's own design. */
export const certificates = pgTable(
  'certificates',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    classId: uuid('class_id'),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    templateKey: text('template_key'),
    designId: uuid('design_id'),
    issuedOn: date('issued_on').notNull(),
    serial: text('serial').notNull(),
    issuedBy: uuid('issued_by').notNull(),
    createdAt: createdAt(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('certificates_serial').on(t.serial),
    memberFk(t, t.studentUserId),
    memberFk(t, t.issuedBy),
    memberFk(t, t.revokedBy),
    tenantFk(t, t.classId, classes),
    tenantFk(t, t.designId, certificateDesigns),
    index('certificates_student_idx').on(t.studentUserId),
    check(
      'certificates_kind',
      sql`${t.kind} in ('merit', 'attendance', 'sports', 'completion', 'position', 'participation', 'custom')`,
    ),
    check('certificates_look', sql`(${t.templateKey} is null) <> (${t.designId} is null)`),
    check('certificates_revoked', sql`(${t.revokedAt} is null) = (${t.revokedBy} is null)`),
  ],
);
