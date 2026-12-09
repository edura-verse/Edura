import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { campusDefaultCol, campusFk, idCol, tenantCol } from '../../../platform/db/columns.js';

/** A school's own template, or its edited copy of a built-in one (same key). Built-ins live in code. */
export const letterTemplates = pgTable(
  'letter_templates',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    audience: text('audience').notNull(), // 'student' | 'staff'
    body: text('body').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('letter_templates_key').on(t.institutionId, t.key)],
);

/** An issued letter keeps its final text: template edits never change it. */
export const letters = pgTable(
  'letters',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    templateKey: text('template_key').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    serial: text('serial').notNull(),
    issuedBy: uuid('issued_by').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by'),
  },
  (t) => [
    unique('letters_serial').on(t.institutionId, t.serial),
    index('letters_user_idx').on(t.institutionId, t.userId),
    campusFk(t),
  ],
);

/** Next letter number per organization and year (org-level: serials are unique across campuses). */
export const letterCounters = pgTable(
  'letter_counters',
  {
    institutionId: tenantCol(),
    year: integer('year').notNull(),
    last: integer('last').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.year] })],
);
