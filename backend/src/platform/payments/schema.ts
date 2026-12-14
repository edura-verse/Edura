import { sql } from 'drizzle-orm';
import {
  check,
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
import { feeReceipts, feeVouchers } from '../../modules/fees/infrastructure/schema.js';
import { campusCol, campusFk, createdAt, idCol, tenantCol, tenantFk } from '../db/columns.js';

/** os-s2: one online payment attempt by a family for one voucher. Mutable (status), never deleted. */
export const paymentIntents = pgTable(
  'payment_intents',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    voucherId: uuid('voucher_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    payerUserId: uuid('payer_user_id').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    // created -> pending (customer sent to the provider) -> succeeded | failed | expired | cancelled
    status: text('status').notNull().default('created'),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    checkoutUrl: text('checkout_url'),
    receiptId: uuid('receipt_id'),
    failureReason: text('failure_reason'),
    idempotencyKey: uuid('idempotency_key'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('payment_intents_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.voucherId, feeVouchers),
    tenantFk(t, t.receiptId, feeReceipts),
    check('payment_intents_amount_positive', sql`${t.amountMinor} > 0`),
    check(
      'payment_intents_status',
      sql`${t.status} in ('created', 'pending', 'succeeded', 'failed', 'expired', 'cancelled')`,
    ),
    uniqueIndex('payment_intents_provider_ref')
      .on(t.provider, t.providerRef)
      .where(sql`${t.providerRef} is not null`),
    uniqueIndex('payment_intents_idempotency')
      .on(t.institutionId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('payment_intents_voucher_idx').on(t.voucherId),
  ],
);

/** os-s2: every provider notification, as received. Append-only; the same event id is processed once. */
export const paymentEvents = pgTable(
  'payment_events',
  {
    institutionId: tenantCol(),
    id: idCol(),
    intentId: uuid('intent_id').notNull(),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    // applied (a receipt was issued) | ignored (already final, or amount mismatch) | failed
    outcome: text('outcome').notNull(),
    detail: text('detail'),
    payload: jsonb('payload').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.intentId, paymentIntents),
    unique('payment_events_event_key').on(t.provider, t.eventId),
    check('payment_events_outcome', sql`${t.outcome} in ('applied', 'ignored', 'failed')`),
  ],
);
