import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../../modules/identity/infrastructure/schema.js';

// Platform-level tables (no tenant, no institution_id: test/rls-inventory.test.ts would then demand
// tenant RLS). Read and written through Db.global, like sessions.

/** Heat, cooldown and bans per key (`ip:<ipKey>`, `acct:<userId>`, `dev:<hash>`, `user:<userId>`). */
export const securityState = pgTable(
  'security_state',
  {
    key: text('key').primaryKey(),
    /** The score as it was at `scored_at`; it decays from there. */
    score: real('score').notNull().default(0),
    scoredAt: timestamp('scored_at', { withTimezone: true }).notNull().defaultNow(),
    /** Consecutive failures (drives the cooldown). */
    strikes: integer('strikes').notNull().default(0),
    /** Bans and locks so far (drives the doubling). */
    bans: integer('bans').notNull().default(0),
    /** A trusted device may bypass a cooldown. */
    cooldownUntil: timestamp('cooldown_until', { withTimezone: true }),
    /** A lock or ban is never bypassed. */
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('security_state_updated_idx').on(t.updatedAt)],
);

/** One row per tier change, ban, cooldown, honeypot and canary hit. Swept after 90 days. */
export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    tier: text('tier'),
    userId: uuid('user_id'),
    requestId: text('request_id'),
    /** Never a password, token or code. An institute id, when there is one, lives here. */
    meta: jsonb('meta'),
  },
  (t) => [index('security_events_at_idx').on(t.at)],
);

/** Hashes of decoy tokens handed to scanners; using one later burns the client. */
export const canaryTokens = pgTable('canary_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  kind: text('kind').notNull(),
  /** The ip key the decoy was given to: names the leak. */
  issuedTo: text('issued_to').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Devices a person fully signed in from (security spec, Layer 2): only the cookie's hash is kept. */
export const trustedDevices = pgTable(
  'trusted_devices',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceHash: text('device_hash').notNull(),
    firstSeen: timestamp('first_seen', { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceHash] })],
);
