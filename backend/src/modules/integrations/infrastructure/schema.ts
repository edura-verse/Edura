import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, idCol, tenantCol, tenantFk } from '../../../platform/db/columns.js';

/** Read-only API keys (spec §6). Only the sha256 of the key is stored. Organization level. */
export const apiKeys = pgTable(
  'api_keys',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    label: text('label').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    /** First 12 characters, shown in the list so a key can be recognised. */
    prefix: text('prefix').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    /** The lists this key may read (API_SCOPES); fixed at creation. */
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    check(
      'api_keys_scopes_check',
      sql`cardinality(${t.scopes}) >= 1 AND ${t.scopes} <@ ARRAY['students','staff','classes','attendance','fee_vouchers','payments','exams']::text[]`,
    ),
  ],
);

/** Calls per key, endpoint and day (shown on Admin -> Integrations). */
export const apiKeyUsage = pgTable(
  'api_key_usage',
  {
    institutionId: tenantCol(),
    keyId: uuid('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    endpoint: text('endpoint').notNull(),
    calls: integer('calls').notNull().default(0),
  },
  (t) => [primaryKey({ name: 'api_key_usage_pk', columns: [t.keyId, t.day, t.endpoint] })],
);

export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    url: text('url').notNull(),
    events: text('events').array().notNull(),
    /** Signing secret, sealed with SecretBox (never stored in plain text). */
    secretSealed: text('secret_sealed').notNull(),
    active: boolean('active').notNull().default(true),
    failuresInRow: integer('failures_in_row').notNull().default(0),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('webhook_endpoints_tenant_id_key').on(t.institutionId, t.id)],
);

/** Outbox: written in the same transaction as the change, sent by the worker. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    endpointId: uuid('endpoint_id').notNull(),
    event: text('event').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'), // pending | sent | failed | skipped
    attempts: smallint('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [
    tenantFk(t, t.endpointId, webhookEndpoints).onDelete('cascade'),
    index('webhook_deliveries_due_idx').on(t.status, t.nextAttemptAt),
  ],
);
