import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { campusCol, campusFk, createdAt, idCol, tenantCol } from '../db/columns.js';

/** One institute's edited rules for one approval kind. No row = the default the kind declares in code. */
export const approvalPolicies = pgTable(
  'approval_policies',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    kind: text('kind').notNull(),
    /** [{ permission, minAmountMinor? }], in the order the steps must approve. */
    steps: jsonb('steps').notNull(),
    escalateAfterDays: smallint('escalate_after_days'),
    allowSameApprover: boolean('allow_same_approver').notNull().default(false),
    /** false = this kind needs no approval in this institute (the module then applies the change at once). */
    active: boolean('active').notNull().default(true),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('approval_policies_kind_key').on(t.institutionId, t.kind),
    check(
      'approval_policies_days',
      sql`${t.escalateAfterDays} is null or ${t.escalateAfterDays} > 0`,
    ),
  ],
);

export const approvalRequests = pgTable(
  'approval_requests',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol().primaryKey(),
    kind: text('kind').notNull(),
    subjectId: uuid('subject_id').notNull(),
    summary: text('summary').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }),
    status: text('status').notNull().default('pending'),
    currentStep: smallint('current_step').notNull().default(0),
    /** The steps that apply to this amount, frozen when the request was made (later rule edits never change it). */
    steps: jsonb('steps').notNull(),
    allowSameApprover: boolean('allow_same_approver').notNull().default(false),
    escalateAfterDays: smallint('escalate_after_days'),
    stepStartedAt: timestamp('step_started_at', { withTimezone: true }).notNull().defaultNow(),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    requestedBy: uuid('requested_by').notNull(),
    createdAt: createdAt(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    check(
      'approval_requests_status',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'cancelled')`,
    ),
    check('approval_requests_amount', sql`${t.amountMinor} is null or ${t.amountMinor} >= 0`),
    // One open request per subject: a second "please approve" for the same thing is refused.
    uniqueIndex('approval_requests_pending_key')
      .on(t.institutionId, t.kind, t.subjectId)
      .where(sql`${t.status} = 'pending'`),
    index('approval_requests_status_idx').on(t.institutionId, t.status, t.createdAt),
    index('approval_requests_requester_idx').on(t.institutionId, t.requestedBy),
  ],
);

/** Append-only: approve | reject | comment | delegate | escalate | cancel. */
export const approvalActions = pgTable(
  'approval_actions',
  {
    institutionId: tenantCol(),
    campusId: uuid('campus_id').notNull(),
    id: idCol().primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => approvalRequests.id),
    action: text('action').notNull(),
    step: smallint('step').notNull().default(0),
    /** null for the system (escalation job). */
    actorUserId: uuid('actor_user_id'),
    /** Set when the actor decided under a delegation: the person whose authority was used. */
    onBehalfOf: uuid('on_behalf_of'),
    /** delegate: the person the work was handed to. */
    targetUserId: uuid('target_user_id'),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    check(
      'approval_actions_action',
      sql`${t.action} in ('approve', 'reject', 'comment', 'delegate', 'escalate', 'cancel')`,
    ),
    index('approval_actions_request_idx').on(t.requestId, t.createdAt),
  ],
);

/** "While I am away, X may decide what I could decide." A window of dates; revoked rows stay for history. */
export const approvalDelegations = pgTable(
  'approval_delegations',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    fromUserId: uuid('from_user_id').notNull(),
    toUserId: uuid('to_user_id').notNull(),
    fromDate: date('from_date').notNull(),
    toDate: date('to_date').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('approval_delegations_window', sql`${t.toDate} >= ${t.fromDate}`),
    check('approval_delegations_other', sql`${t.fromUserId} <> ${t.toUserId}`),
    index('approval_delegations_to_idx').on(t.institutionId, t.toUserId),
  ],
);
