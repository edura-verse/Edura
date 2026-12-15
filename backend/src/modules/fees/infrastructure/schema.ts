import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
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
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';
import { students } from '../../people/infrastructure/schema.js';
import { institutions } from '../../tenancy/infrastructure/schema.js';

// Money is integer minor units (paisa), currency PKR. Payments are append-only records.
export const feeVouchers = pgTable(
  'fee_vouchers',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    campusId: campusCol(),
    id: uuid('id').notNull().default(sql`uuidv7()`),
    // The number a family reads out at the counter. Unique across Edura (vouchers are campus-scoped,
    // so a per-school "max + 1" could not see every campus); never reused or edited.
    voucherNo: integer('voucher_no').notNull().generatedAlwaysAsIdentity({ startWith: 100001 }),
    studentUserId: uuid('student_user_id').notNull(),
    title: text('title').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull().default('PKR'),
    dueOn: date('due_on').notNull(),
    // Set when generated from a fee structure; one voucher per structure, student and period.
    structureId: uuid('structure_id'),
    period: text('period'),
    // Extra charges itemised on the voucher (e.g. air conditioning). amount_minor already includes them.
    charges: jsonb('charges')
      .$type<{ label: string; amountMinor: number }[]>()
      .notNull()
      .default([]),
    // Late fee rule: lateFeeMinor once, or per day / week / month late, until the voucher is paid.
    lateFeeMode: text('late_fee_mode'),
    lateFeeMinor: integer('late_fee_minor'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // os-s2: the fee head this voucher is for (reports group by it), and installments. A voucher split
    // into installments keeps split_at; each installment voucher points at it with its own number.
    feeHeadId: uuid('fee_head_id'),
    parentVoucherId: uuid('parent_voucher_id'),
    installmentNo: integer('installment_no'),
    installmentCount: integer('installment_count'),
    splitAt: timestamp('split_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('fee_vouchers_tenant_id_key').on(t.institutionId, t.id),
    unique('fee_vouchers_voucher_no_key').on(t.voucherNo),
    check('fee_vouchers_amount_positive', sql`${t.amountMinor} > 0`),
    check('fee_vouchers_charges_array', sql`jsonb_typeof(${t.charges}) = 'array'`),
    check(
      'fee_vouchers_late_fee',
      sql`(${t.lateFeeMode} is null and ${t.lateFeeMinor} is null) or (${t.lateFeeMode} in ('once', 'day', 'week', 'month') and ${t.lateFeeMinor} > 0)`,
    ),
    uniqueIndex('fee_vouchers_structure_period')
      .on(t.institutionId, t.structureId, t.studentUserId, t.period)
      .where(sql`${t.structureId} is not null`),
    foreignKey({
      columns: [t.institutionId, t.studentUserId],
      foreignColumns: [students.institutionId, students.userId],
    }),
    // os-s2
    check(
      'fee_vouchers_installment',
      sql`(${t.parentVoucherId} is null and ${t.installmentNo} is null and ${t.installmentCount} is null) or (${t.parentVoucherId} is not null and ${t.installmentNo} between 1 and ${t.installmentCount} and ${t.installmentCount} between 2 and 12)`,
    ),
    foreignKey({
      columns: [t.institutionId, t.parentVoucherId],
      foreignColumns: [t.institutionId, t.id],
      name: 'fee_vouchers_parent_fk',
    }),
    tenantFk(t, t.feeHeadId, feeHeads),
    index('fee_vouchers_parent_idx').on(t.parentVoucherId),
  ],
);

export const feePayments = pgTable(
  'fee_payments',
  {
    institutionId: uuid('institution_id').notNull(),
    campusId: campusCol(),
    id: uuid('id').notNull().default(sql`uuidv7()`),
    voucherId: uuid('voucher_id').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    receivedOn: date('received_on').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    recordedBy: uuid('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    // os-s2: the receipt this payment belongs to (one receipt can cover several vouchers), and the
    // client's idempotency key (a repeat of the same key returns the first payment).
    receiptId: uuid('receipt_id').notNull(),
    idempotencyKey: uuid('idempotency_key'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    check('fee_payments_amount_positive', sql`${t.amountMinor} > 0`),
    foreignKey({
      columns: [t.institutionId, t.voucherId],
      foreignColumns: [feeVouchers.institutionId, feeVouchers.id],
    }),
    tenantFk(t, t.receiptId, feeReceipts),
    uniqueIndex('fee_payments_idempotency')
      .on(t.institutionId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('fee_payments_receipt_idx').on(t.receiptId),
  ],
);

const FEE_KINDS = sql`'monthly', 'annual', 'admission', 'registration', 'exam', 'transport', 'other'`;

/** os-s2: a named kind of charge (Tuition, Transport, Lab...). Structures and vouchers may point at one. */
export const feeHeads = pgTable(
  'fee_heads',
  {
    institutionId: tenantCol(),
    id: idCol(),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('other'),
    taxable: boolean('taxable').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('fee_heads_tenant_id_key').on(t.institutionId, t.id),
    uniqueIndex('fee_heads_name_key').on(t.institutionId, sql`lower(${t.name})`),
    check('fee_heads_kind', sql`${t.kind} in (${FEE_KINDS})`),
    check('fee_heads_name', sql`length(trim(${t.name})) between 2 and 60`),
  ],
);

/**
 * os-s2: one row per institute. Sibling-discount rule, the receipt number counter, the payment
 * gateway choice (credentials live in the encrypted provider-secrets store, never here) and the saved
 * bank-statement column mapping.
 */
export const feeSettings = pgTable(
  'fee_settings',
  {
    institutionId: tenantCol(),
    siblingEnabled: boolean('sibling_enabled').notNull().default(false),
    // Basis points off a voucher: 1000 = 10.00%. The 2nd child and the 3rd and later children.
    siblingSecondBps: integer('sibling_second_bps').notNull().default(0),
    siblingThirdBps: integer('sibling_third_bps').notNull().default(0),
    // Null: the discount applies to every fee head.
    siblingHeadId: uuid('sibling_head_id'),
    lastReceiptNo: integer('last_receipt_no').notNull().default(0),
    // A single reduction at or above this many paisa waits for a fee_adjustment_high approval. Null: never.
    adjustmentThresholdMinor: integer('adjustment_threshold_minor'),
    gatewayProvider: text('gateway_provider'),
    gatewayEnabled: boolean('gateway_enabled').notNull().default(false),
    statementMapping: jsonb('statement_mapping'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId] }),
    tenantFk(t, t.siblingHeadId, feeHeads),
    check(
      'fee_settings_bps',
      sql`${t.siblingSecondBps} between 0 and 10000 and ${t.siblingThirdBps} between 0 and 10000`,
    ),
    check(
      'fee_settings_threshold',
      sql`${t.adjustmentThresholdMinor} is null or ${t.adjustmentThresholdMinor} > 0`,
    ),
  ],
);

/** os-s2: a standing concession or scholarship, applied automatically when vouchers are generated. */
export const studentConcessions = pgTable(
  'student_concessions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    // Null: every fee head.
    feeHeadId: uuid('fee_head_id'),
    kind: text('kind').notNull(),
    // Exactly one of the two: basis points of the voucher, or a fixed amount per voucher.
    bps: integer('bps'),
    fixedMinor: integer('fixed_minor'),
    fromDate: date('from_date').notNull(),
    toDate: date('to_date'),
    reason: text('reason').notNull(),
    // pending until the fee_concession approval is granted; ended when stopped early.
    status: text('status').notNull().default('pending'),
    requestedBy: uuid('requested_by').notNull(),
    approvedBy: uuid('approved_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('student_concessions_tenant_id_key').on(t.institutionId, t.id),
    foreignKey({
      columns: [t.institutionId, t.studentUserId],
      foreignColumns: [students.institutionId, students.userId],
    }),
    tenantFk(t, t.feeHeadId, feeHeads),
    memberFk(t, t.requestedBy),
    check('student_concessions_kind', sql`${t.kind} in ('scholarship', 'discount', 'concession')`),
    check(
      'student_concessions_amount',
      sql`(${t.bps} is not null and ${t.fixedMinor} is null and ${t.bps} between 1 and 10000) or (${t.bps} is null and ${t.fixedMinor} > 0)`,
    ),
    check('student_concessions_dates', sql`${t.toDate} is null or ${t.toDate} >= ${t.fromDate}`),
    check(
      'student_concessions_status',
      sql`${t.status} in ('pending', 'active', 'rejected', 'ended')`,
    ),
    check('student_concessions_reason', sql`length(trim(${t.reason})) > 0`),
    index('student_concessions_student_idx').on(t.studentUserId),
  ],
);

/**
 * os-s2: a refund or a large adjustment waiting for approval. The money record (fee_refunds, or a
 * fee_adjustments row) is only written when the approval is granted, from the same transaction.
 */
export const feeRequests = pgTable(
  'fee_requests',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    kind: text('kind').notNull(),
    voucherId: uuid('voucher_id').notNull(),
    // Refund: the amount handed back (positive). Adjustment: the signed change to the voucher.
    amountMinor: integer('amount_minor').notNull(),
    // Refund: how it was handed back. Adjustment: the adjustment kind.
    method: text('method'),
    reference: text('reference'),
    adjustmentKind: text('adjustment_kind'),
    // Refund: the day the money was handed back.
    onDate: date('on_date'),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    requestedBy: uuid('requested_by').notNull(),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    idempotencyKey: uuid('idempotency_key'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('fee_requests_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.voucherId, feeVouchers),
    check('fee_requests_kind', sql`${t.kind} in ('refund', 'adjustment')`),
    check('fee_requests_amount', sql`${t.amountMinor} <> 0`),
    check(
      'fee_requests_status',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'cancelled')`,
    ),
    check('fee_requests_reason', sql`length(trim(${t.reason})) > 0`),
    uniqueIndex('fee_requests_idempotency')
      .on(t.institutionId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('fee_requests_voucher_idx').on(t.voucherId),
  ],
);

/** os-s2: money handed back. Append-only; a row exists only for an approved fee_requests refund. */
export const feeRefunds = pgTable(
  'fee_refunds',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    voucherId: uuid('voucher_id').notNull(),
    requestId: uuid('request_id').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    reason: text('reason').notNull(),
    refundedOn: date('refunded_on').notNull(),
    recordedBy: uuid('recorded_by').notNull(),
    idempotencyKey: uuid('idempotency_key'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.voucherId, feeVouchers),
    tenantFk(t, t.requestId, feeRequests),
    unique('fee_refunds_request_key').on(t.requestId),
    check('fee_refunds_amount_positive', sql`${t.amountMinor} > 0`),
    uniqueIndex('fee_refunds_idempotency')
      .on(t.institutionId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('fee_refunds_voucher_idx').on(t.voucherId),
  ],
);

/**
 * os-s2: a receipt. One per counter payment (which may cover several vouchers) or online payment.
 * Numbered per institute without gaps; immutable once issued.
 */
export const feeReceipts = pgTable(
  'fee_receipts',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    receiptNo: integer('receipt_no').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    totalMinor: integer('total_minor').notNull(),
    receivedOn: date('received_on').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    source: text('source').notNull().default('counter'),
    recordedBy: uuid('recorded_by').notNull(),
    idempotencyKey: uuid('idempotency_key'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('fee_receipts_tenant_id_key').on(t.institutionId, t.id),
    unique('fee_receipts_no_key').on(t.institutionId, t.receiptNo),
    foreignKey({
      columns: [t.institutionId, t.studentUserId],
      foreignColumns: [students.institutionId, students.userId],
    }),
    check('fee_receipts_total_positive', sql`${t.totalMinor} > 0`),
    check('fee_receipts_source', sql`${t.source} in ('counter', 'online')`),
    uniqueIndex('fee_receipts_idempotency')
      .on(t.institutionId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('fee_receipts_student_idx').on(t.studentUserId),
  ],
);

/** os-s2: one uploaded bank statement. The lines are matched to payments by a person; nothing posts by itself. */
export const bankStatements = pgTable(
  'bank_statements',
  {
    institutionId: tenantCol(),
    id: idCol(),
    filename: text('filename').notNull(),
    lineCount: integer('line_count').notNull(),
    importedBy: uuid('imported_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('bank_statements_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.importedBy),
  ],
);

export const bankStatementLines = pgTable(
  'bank_statement_lines',
  {
    institutionId: tenantCol(),
    id: idCol(),
    statementId: uuid('statement_id').notNull(),
    lineNo: integer('line_no').notNull(),
    postedOn: date('posted_on').notNull(),
    description: text('description').notNull().default(''),
    reference: text('reference'),
    creditMinor: integer('credit_minor').notNull(),
    // unmatched | suggested (one candidate) | ambiguous (several) | confirmed | ignored
    status: text('status').notNull().default('unmatched'),
    // The payment this line was matched to (set when suggested; kept when confirmed).
    paymentId: uuid('payment_id'),
    candidates: jsonb('candidates').$type<string[]>().notNull().default([]),
    matchedBy: text('matched_by'),
    confirmedBy: uuid('confirmed_by'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.statementId, bankStatements),
    unique('bank_statement_lines_no_key').on(t.statementId, t.lineNo),
    check(
      'bank_statement_lines_status',
      sql`${t.status} in ('unmatched', 'suggested', 'ambiguous', 'confirmed', 'ignored')`,
    ),
    check('bank_statement_lines_credit', sql`${t.creditMinor} > 0`),
    // A payment is reconciled once: two confirmed lines may not claim the same payment.
    uniqueIndex('bank_statement_lines_payment_once')
      .on(t.institutionId, t.paymentId)
      .where(sql`${t.status} = 'confirmed'`),
    index('bank_statement_lines_statement_idx').on(t.statementId),
  ],
);
