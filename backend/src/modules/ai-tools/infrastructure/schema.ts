import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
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

/** One row per institute: AI on/off, the monthly quota it chose (never above the platform ceiling) and roles switched off. */
export const aiSettings = pgTable(
  'ai_settings',
  {
    institutionId: tenantCol(),
    enabled: boolean('enabled').notNull().default(true),
    /** Generations per UTC month; null = the platform ceiling (AI_TENANT_MONTHLY_QUOTA). */
    monthlyQuota: integer('monthly_quota'),
    /** Role keys that may not use the AI tools even though the role holds ai:use. */
    disabledRoles: text('disabled_roles').array().notNull().default(sql`'{}'::text[]`),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId] }),
    check('ai_settings_quota', sql`${t.monthlyQuota} is null or ${t.monthlyQuota} >= 0`),
  ],
);

/**
 * A saved AI generation (lesson plan, worksheet, ...). Private to its owner. `inputs` holds only the
 * curriculum inputs AFTER the PII scrubber ran, never the raw text a teacher typed. `output` is the
 * validated, editable result; it stays null until the run is done (no partial saves).
 */
export const aiGenerations = pgTable(
  'ai_generations',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    ownerUserId: uuid('owner_user_id').notNull(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    /** queued -> running -> done | failed. */
    status: text('status').notNull().default('queued'),
    inputs: jsonb('inputs').notNull(),
    output: jsonb('output'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    model: text('model'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }).notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
    /** Made when the form opens; a repeat of the same key returns the first row instead of a second. */
    idempotencyKey: uuid('idempotency_key'),
    archived: boolean('archived').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('ai_generations_tenant_id_key').on(t.institutionId, t.id),
    unique('ai_generations_idem_key').on(t.institutionId, t.idempotencyKey),
    memberFk(t, t.ownerUserId),
    index('ai_generations_owner_idx').on(t.ownerUserId, t.createdAt),
    check('ai_generations_status', sql`${t.status} in ('queued', 'running', 'done', 'failed')`),
    check('ai_generations_kind', sql`length(${t.kind}) between 1 and 30`),
    check('ai_generations_title', sql`length(${t.title}) between 1 and 200`),
    check('ai_generations_done_has_output', sql`${t.status} <> 'done' or ${t.output} is not null`),
  ],
);

/** Institute-shared (or private) prompt presets: a name and a set of curriculum inputs for one kind. */
export const aiTemplates = pgTable(
  'ai_templates',
  {
    institutionId: tenantCol(),
    id: idCol(),
    ownerUserId: uuid('owner_user_id').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    inputs: jsonb('inputs').notNull(),
    /** true: every teacher of the institute sees it. */
    shared: boolean('shared').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('ai_templates_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.ownerUserId),
    check('ai_templates_name', sql`length(${t.name}) between 1 and 100`),
    check('ai_templates_kind', sql`length(${t.kind}) between 1 and 30`),
  ],
);
