import { sql } from 'drizzle-orm';
import {
  check,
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
import { campusCol, campusFk } from '../../../platform/db/columns.js';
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
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    check('fee_payments_amount_positive', sql`${t.amountMinor} > 0`),
    foreignKey({
      columns: [t.institutionId, t.voucherId],
      foreignColumns: [feeVouchers.institutionId, feeVouchers.id],
    }),
  ],
);
