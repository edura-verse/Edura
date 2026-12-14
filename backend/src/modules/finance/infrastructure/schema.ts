import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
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
  campusDefaultCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';
import { classes } from '../../academics/infrastructure/schema.js';
import { feeHeads, feeVouchers } from '../../fees/infrastructure/schema.js';

/** A recurring or one-off charge, for a whole class, one student, or everyone (neither set). */
export const feeStructures = pgTable(
  'fee_structures',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    classId: uuid('class_id'),
    studentUserId: uuid('student_user_id'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    // os-s2: vouchers generated from this structure are for this fee head.
    feeHeadId: uuid('fee_head_id'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('fee_structures_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.feeHeadId, feeHeads),
    tenantFk(t, t.classId, classes),
    memberFk(t, t.studentUserId),
    check('fee_structures_amount_positive', sql`${t.amountMinor} > 0`),
    check(
      'fee_structures_kind',
      sql`${t.kind} in ('monthly', 'annual', 'admission', 'registration', 'exam', 'transport', 'other')`,
    ),
    check('fee_structures_one_target', sql`${t.classId} is null or ${t.studentUserId} is null`),
  ],
);

/**
 * Changes to what one voucher costs: scholarships, discounts, waivers (negative) and late fees
 * (positive). Append-only; who authorised it and why are mandatory.
 */
export const feeAdjustments = pgTable(
  'fee_adjustments',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    voucherId: uuid('voucher_id').notNull(),
    kind: text('kind').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    reason: text('reason').notNull(),
    authorizedBy: uuid('authorized_by').notNull(),
    createdAt: createdAt(),
    // os-s2: a repeat of the same client key returns the first adjustment.
    idempotencyKey: uuid('idempotency_key'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.voucherId, feeVouchers),
    memberFk(t, t.authorizedBy),
    uniqueIndex('fee_adjustments_idempotency')
      .on(t.institutionId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    check('fee_adjustments_nonzero', sql`${t.amountMinor} <> 0`),
    check('fee_adjustments_reason', sql`length(trim(${t.reason})) > 0`),
    check(
      'fee_adjustments_kind',
      sql`${t.kind} in ('scholarship', 'discount', 'sibling_discount', 'concession', 'waiver', 'late_fee', 'custom', 'installment_split')`,
    ),
    index('fee_adjustments_voucher_idx').on(t.voucherId),
  ],
);

/** The school's own income and expenses (student fee payments are counted separately). */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    kind: text('kind').notNull(),
    category: text('category').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    onDate: date('on_date').notNull(),
    reference: text('reference'),
    note: text('note'),
    attachmentRef: text('attachment_ref'),
    recordedBy: uuid('recorded_by').notNull(),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidReason: text('void_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    check('ledger_amount_positive', sql`${t.amountMinor} > 0`),
    check('ledger_kind', sql`${t.kind} in ('income', 'expense')`),
    index('ledger_tenant_date_idx').on(t.institutionId, t.onDate),
  ],
);
