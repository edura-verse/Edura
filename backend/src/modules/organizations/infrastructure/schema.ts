import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { idCol, tenantCol } from '../../../platform/db/columns.js';
import { institutions, organizations } from '../../tenancy/infrastructure/schema.js';

// os-s10: head office. Everything here is organization level (no institution_id) except
// institute_policies, which is the institute's own copy of a shared policy.

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

const orgCol = () =>
  uuid('organization_id')
    .notNull()
    .default(sql`current_org_id()`)
    .references(() => organizations.id);

/** Shared library kinds. `message_template` copies land in the communication hub's templates. */
export const SHARED_KINDS = ['letter_template', 'message_template', 'policy', 'course'] as const;

/** A template, policy document or course the head office shares. Institutes COPY it: tenancy stays strict. */
export const orgSharedItems = pgTable(
  'org_shared_items',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: orgCol(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    payload: jsonb('payload').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'org_shared_items_kind',
      sql`${t.kind} in ('letter_template', 'message_template', 'policy', 'course')`,
    ),
    index('org_shared_items_org_idx').on(t.organizationId, t.kind),
  ],
);

/** Where a shared item was copied to (one copy per institute; repeating the copy returns this row). */
export const orgSharedCopies = pgTable(
  'org_shared_copies',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: orgCol(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => orgSharedItems.id),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    localRef: text('local_ref'),
    copiedBy: uuid('copied_by').notNull(),
    copiedAt: timestamp('copied_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('org_shared_copies_once').on(t.itemId, t.institutionId)],
);

/** Defaults the head office pushes to institutes (a whitelist of institution_settings fields). */
export const orgSettings = pgTable('org_settings', {
  organizationId: orgCol().primaryKey(),
  defaults: jsonb('defaults').notNull().default(sql`'{}'::jsonb`),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A policy document copied into an institute from the shared library (read-only there). */
export const institutePolicies = pgTable(
  'institute_policies',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    sourceItemId: uuid('source_item_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Migration 0081: the institute's own policies. A new version is a new row pointing at the one
     * it replaces; the text of an old one never changes. `roles` empty = all staff.
     */
    version: integer('version').notNull().default(1),
    previousId: uuid('previous_id'),
    roles: text('roles').array().notNull().default(sql`'{}'`),
    fileName: text('file_name'),
    fileType: text('file_type'),
    file: bytea('file'),
  },
  (t) => [
    index('institute_policies_idx').on(t.institutionId, t.createdAt),
    index('institute_policies_previous_idx').on(t.previousId),
  ],
);

/**
 * Franchise terms (D6) for one institute: a share of the fees it collected (basis points) and/or a
 * fixed amount per active student per month, billed from `billingDay`. No rates are assumed.
 */
export const franchiseAgreements = pgTable(
  'franchise_agreements',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: orgCol(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    royaltyBps: integer('royalty_bps').notNull().default(0),
    perStudentMinor: integer('per_student_minor').notNull().default(0),
    billingDay: smallint('billing_day').notNull().default(1),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('franchise_agreements_one_active').on(t.institutionId).where(sql`${t.active}`),
    check('franchise_agreements_bps', sql`${t.royaltyBps} between 0 and 10000`),
    check('franchise_agreements_student', sql`${t.perStudentMinor} >= 0`),
    check('franchise_agreements_day', sql`${t.billingDay} between 1 and 28`),
    check('franchise_agreements_some_rate', sql`${t.royaltyBps} > 0 or ${t.perStudentMinor} > 0`),
    check('franchise_agreements_dates', sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`),
  ],
);

/** A monthly bill from the head office to one institute. Immutable once issued (only voiding changes it). */
export const franchiseInvoices = pgTable(
  'franchise_invoices',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: orgCol(),
    agreementId: uuid('agreement_id')
      .notNull()
      .references(() => franchiseAgreements.id),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    invoiceNo: text('invoice_no').notNull(),
    /** YYYY-MM, the month billed. */
    period: text('period').notNull(),
    collectedMinor: bigint('collected_minor', { mode: 'number' }).notNull(),
    activeStudents: integer('active_students').notNull(),
    royaltyBps: integer('royalty_bps').notNull(),
    perStudentMinor: integer('per_student_minor').notNull(),
    royaltyMinor: bigint('royalty_minor', { mode: 'number' }).notNull(),
    studentFeeMinor: bigint('student_fee_minor', { mode: 'number' }).notNull(),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    dueOn: date('due_on').notNull(),
    issuedBy: uuid('issued_by').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by'),
    voidReason: text('void_reason'),
  },
  (t) => [
    unique('franchise_invoices_no').on(t.organizationId, t.invoiceNo),
    uniqueIndex('franchise_invoices_period_once')
      .on(t.agreementId, t.period)
      .where(sql`${t.voidedAt} is null`),
    check('franchise_invoices_period', sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check('franchise_invoices_nonneg', sql`${t.totalMinor} >= 0 and ${t.collectedMinor} >= 0`),
  ],
);

/** A correction to an invoice (credit negative, charge positive). Append-only. */
export const franchiseAdjustments = pgTable(
  'franchise_adjustments',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: orgCol(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => franchiseInvoices.id),
    amountMinor: integer('amount_minor').notNull(),
    reason: text('reason').notNull(),
    idempotencyKey: text('idempotency_key'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('franchise_adjustments_nonzero', sql`${t.amountMinor} <> 0`),
    unique('franchise_adjustments_key').on(t.organizationId, t.idempotencyKey),
  ],
);

/** Money received against an invoice. Append-only; the outstanding amount is derived. */
export const franchisePayments = pgTable(
  'franchise_payments',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: orgCol(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => franchiseInvoices.id),
    amountMinor: integer('amount_minor').notNull(),
    receivedOn: date('received_on').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    idempotencyKey: text('idempotency_key'),
    recordedBy: uuid('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('franchise_payments_positive', sql`${t.amountMinor} > 0`),
    unique('franchise_payments_key').on(t.organizationId, t.idempotencyKey),
  ],
);
