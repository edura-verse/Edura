import { sql } from 'drizzle-orm';
import { check, integer, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Internal portal (spec 2026-11-09). Not tenant tables: only the platform database role may touch
// them (the migration revokes the runtime role), except platform_settings, which schools read.

/** Edura's own staff. Created only by `pnpm portal:add-staff`; there is no sign-up. */
export const platformStaff = pgTable('platform_staff', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  /**
   * Authenticator secret, encrypted (SecretBox, bound to the staff id). Null until the first
   * sign-in, which sets it up; from then on every sign-in needs it (plus the emailed code).
   */
  totpSecretEnc: text('totp_secret_enc'),
  lastUsedStep: integer('last_used_step').notNull().default(-1),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One sign-in in progress: the password was right, a code was emailed. Only an HMAC of the code is
 * kept. Ten minutes, five tries. On a first sign-in it also holds the new authenticator secret
 * until the person confirms it with a code from their app.
 */
export const platformLoginChallenges = pgTable('platform_login_challenges', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => platformStaff.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  pendingTotpEnc: text('pending_totp_enc'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const platformSessions = pgTable('platform_sessions', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => platformStaff.id, { onDelete: 'cascade' }),
  /** SHA-256 of the cookie token; the token itself is never stored. */
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  ip: text('ip'),
  userAgent: text('user_agent'),
  // 'web' = portal sign-in; 'mcp' = a staff AI app key, accepted only by /portal/mcp.
  kind: text('kind').notNull().default('web'),
  label: text('label'),
});

/** How schools pay Edura, shown on every quote. One row. */
export const platformSettings = pgTable(
  'platform_settings',
  {
    id: smallint('id').primaryKey().default(1),
    paymentContact: text('payment_contact'),
    paymentInstructions: text('payment_instructions'),
    /** data:image/png|jpeg;base64,... (size-limited by the portal API). */
    paymentQr: text('payment_qr'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text('updated_by'),
  },
  (t) => [check('platform_settings_one_row', sql`${t.id} = 1`)],
);
