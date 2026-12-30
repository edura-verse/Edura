import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { campusDefaultCol, campusFk, createdAt, idCol, tenantCol } from '../db/columns.js';

/**
 * The durable job queue (spec 4.4). queued -> running -> done; a failed attempt with retries left is
 * `failed` with a later run_at (the backoff); no retries left is `dead` (kept for support to look at).
 */
export const jobs = pgTable(
  'jobs',
  {
    institutionId: tenantCol(),
    /** Where it was enqueued from; null = organization level. Handlers still run with every campus visible. */
    campusId: campusDefaultCol(),
    id: idCol().primaryKey(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    status: text('status').notNull().default('queued'),
    attempts: smallint('attempts').notNull().default(0),
    maxAttempts: smallint('max_attempts').notNull().default(6),
    lastError: text('last_error'),
    idempotencyKey: text('idempotency_key'),
    /** The lease: a running job whose lease has passed (the worker died) is picked up again. */
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    actorUserId: uuid('actor_user_id'),
    createdAt: createdAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    unique('jobs_idempotency_key').on(t.institutionId, t.idempotencyKey),
    check('jobs_status', sql`${t.status} in ('queued', 'running', 'done', 'failed', 'dead')`),
    check('jobs_attempts', sql`${t.maxAttempts} between 1 and 10 and ${t.attempts} >= 0`),
    index('jobs_due_idx')
      .on(t.status, t.runAt)
      .where(sql`${t.status} in ('queued', 'failed', 'running')`),
    index('jobs_tenant_status_idx').on(t.institutionId, t.status, t.createdAt),
  ],
);
