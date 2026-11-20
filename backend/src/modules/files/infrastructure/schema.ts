import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core';
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
} from '../../../platform/db/columns.js';

/** Metadata of an uploaded file; the bytes live in the file store under `storage_key`. */
export const files = pgTable(
  'files',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    uploadedBy: uuid('uploaded_by').notNull(),
    /** image, audio or pdf: decided from the file's own bytes, never from its name. */
    kind: text('kind').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    originalName: text('original_name').notNull(),
    storageKey: text('storage_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('files_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.uploadedBy),
    check('files_kind', sql`${t.kind} in ('image', 'audio', 'pdf')`),
    check('files_size', sql`${t.sizeBytes} > 0`),
  ],
);
