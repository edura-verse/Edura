import { sql } from 'drizzle-orm';
import {
  check,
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
} from '../../../platform/db/columns.js';

export const requisitions = pgTable(
  'requisitions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    title: text('title').notNull(),
    category: text('category').notNull(),
    description: text('description'),
    quantity: integer('quantity').notNull().default(1),
    estimatedCostMinor: integer('estimated_cost_minor'),
    documentRef: text('document_ref'),
    status: text('status').notNull().default('draft'),
    requesterUserId: uuid('requester_user_id').notNull(),
    reviewerUserId: uuid('reviewer_user_id'),
    rejectionReason: text('rejection_reason'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    // os-s8: purchase orders and requisition lines point at a requisition of the SAME institute.
    unique('requisitions_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.requesterUserId),
    memberFk(t, t.reviewerUserId),
    check('requisitions_quantity', sql`${t.quantity} > 0`),
    check(
      'requisitions_cost',
      sql`${t.estimatedCostMinor} is null or ${t.estimatedCostMinor} >= 0`,
    ),
    check(
      'requisitions_status',
      sql`${t.status} in ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'fulfilled')`,
    ),
    index('requisitions_requester_idx').on(t.requesterUserId),
  ],
);
