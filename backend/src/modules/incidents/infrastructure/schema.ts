import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
} from '../../../platform/db/columns.js';

/** Sensitive: visible only to the reporter, the assigned reviewer, and holders of incidents:manage. */
export const incidents = pgTable(
  'incidents',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    category: text('category').notNull(),
    severity: text('severity').notNull(),
    subjectUserId: uuid('subject_user_id'),
    description: text('description').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    involved: text('involved'),
    evidenceRef: text('evidence_ref'),
    reporterUserId: uuid('reporter_user_id').notNull(),
    reviewerUserId: uuid('reviewer_user_id'),
    status: text('status').notNull().default('open'),
    resolution: text('resolution'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    memberFk(t, t.subjectUserId),
    memberFk(t, t.reporterUserId),
    memberFk(t, t.reviewerUserId),
    check('incidents_severity', sql`${t.severity} in ('low', 'medium', 'high', 'critical')`),
    check('incidents_status', sql`${t.status} in ('open', 'investigating', 'resolved', 'closed')`),
    index('incidents_tenant_idx').on(t.institutionId, t.createdAt),
  ],
);
