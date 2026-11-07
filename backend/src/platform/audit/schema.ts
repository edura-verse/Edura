import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { institutions } from '../../modules/tenancy/infrastructure/schema.js';
import { campusDefaultCol, campusFk } from '../db/columns.js';

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    // Where it happened; NULL = organization level (readable from every campus).
    campusId: campusDefaultCol(),
    actorUserId: uuid('actor_user_id'),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    meta: jsonb('meta'),
    requestId: text('request_id'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_log_tenant_at_idx').on(t.institutionId, t.at), campusFk(t)],
);
