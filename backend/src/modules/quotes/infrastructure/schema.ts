import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  date,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { campusCol, campusFk, memberFk, tenantCol } from '../../../platform/db/columns.js';
import { plans } from '../../billing/infrastructure/schema.js';
import { students } from '../../people/infrastructure/schema.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * A school's order for student places (spec 2026-11-09). Campus-owned: a campus posts it for its
 * own new students. The price is worked out from the number of lines and `pricedOn`.
 *
 * Everything a school buys from Edura has a Q-number (owner 2026-12-20): a `plan_upgrade` quote is
 * the bill for a request to move to a bigger plan. It has no lines, its amount is `estimateMinor`
 * (a month on the new plan), it belongs to one campus only because every quote must, and it is
 * decided on Edura's Plans page; `subscriptions.requested_plan_id` stays the state of the request.
 */
export const quotes = pgTable(
  'quotes',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: uuid('id').notNull().default(sql`uuidv7()`),
    /** Q-10001, Q-10002...: one sequence for every organization, so a number is unique on the portal. */
    number: integer('number').notNull().default(sql`nextval('quote_number_seq')`),
    status: text('status').notNull(),
    /** Price snapshot, minor units (paisa). */
    enrollmentMinor: integer('enrollment_minor').notNull(),
    monthlyMinor: integer('monthly_minor').notNull(),
    pricedOn: date('priced_on').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    forwardedBy: uuid('forwarded_by'),
    forwardedAt: timestamp('forwarded_at', { withTimezone: true }),
    /** Why the owner or Edura returned it; cleared when it is posted again. */
    returnedReason: text('returned_reason'),
    returnedBy: text('returned_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** The platform staff member (email) who approved it. */
    decidedBy: text('decided_by'),
    paymentReference: text('payment_reference'),
    paymentNote: text('payment_note'),
    /** The school's screenshot or PDF of its payment (migration 0080), seen by Edura in the portal. */
    paymentProof: bytea('payment_proof'),
    paymentProofType: text('payment_proof_type'),
    paymentProofAt: timestamp('payment_proof_at', { withTimezone: true }),
    kind: text('kind').notNull().default('students'),
    /** Plan upgrades: the plan asked for, the plan the school was on, and the headcount it was told. */
    planId: uuid('plan_id').references(() => plans.id),
    fromPlanId: uuid('from_plan_id').references(() => plans.id),
    headcount: jsonb('headcount'),
    /** Plan upgrades: about a month on the new plan, in paisa. A guide, not a bill (as on the Billing page). */
    estimateMinor: integer('estimate_minor'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('quotes_tenant_id_key').on(t.institutionId, t.id),
    unique('quotes_number_key').on(t.number),
    memberFk(t, t.createdBy),
    check(
      'quotes_status',
      sql`${t.status} in ('awaiting_owner', 'submitted', 'returned', 'approved')`,
    ),
    check('quotes_kind', sql`${t.kind} in ('students', 'plan_upgrade')`),
    check(
      'quotes_kind_plan',
      sql`(${t.kind} = 'students' and ${t.planId} is null) or (${t.kind} = 'plan_upgrade' and ${t.planId} is not null)`,
    ),
    // One upgrade waiting for Edura per institute; decided ones stay as history.
    uniqueIndex('quotes_one_open_upgrade')
      .on(t.institutionId)
      .where(sql`${t.kind} = 'plan_upgrade' and ${t.status} = 'submitted'`),
    check(
      'quotes_returned_by',
      sql`${t.returnedBy} is null or ${t.returnedBy} in ('owner', 'edura')`,
    ),
  ],
);

/** One pending student per line. Deleting the student (or the quote) removes the line. */
export const quoteLines = pgTable(
  'quote_lines',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    quoteId: uuid('quote_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.quoteId, t.studentUserId] }),
    // A student is ordered once.
    unique('quote_lines_student_key').on(t.institutionId, t.studentUserId),
    foreignKey({
      columns: [t.institutionId, t.quoteId],
      foreignColumns: [quotes.institutionId, quotes.id],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.institutionId, t.studentUserId],
      foreignColumns: [students.institutionId, students.userId],
    }).onDelete('cascade'),
  ],
);
