import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    // Nullable: young students may have no email (username login arrives with the students module).
    email: text('email').unique(),
    // Students and parents who sign in with a username confirm an address here at first sign-in
    // (spec 2026-12-15 §2). NOT unique: one family address may serve a parent and every child.
    contactEmail: text('contact_email'),
    contactEmailVerifiedAt: timestamp('contact_email_verified_at', { withTimezone: true }),
    /** Set once by "Do this later": the account must confirm an email from this moment. */
    contactEmailDueAt: timestamp('contact_email_due_at', { withTimezone: true }),
    // Or a WhatsApp number confirmed at the same step, stored sealed. Not unique either.
    contactPhone: text('contact_phone'),
    contactPhoneVerifiedAt: timestamp('contact_phone_verified_at', { withTimezone: true }),
    displayName: text('display_name').notNull(),
    locale: text('locale').notNull().default('en'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('users_email_lowercase', sql`${t.email} = lower(${t.email})`),
    check('users_contact_email_lowercase', sql`${t.contactEmail} = lower(${t.contactEmail})`),
    check('users_contact_phone_sealed', sql`${t.contactPhone} like 'v1.%'`),
    check('users_status_valid', sql`${t.status} in ('active', 'disabled')`),
  ],
);

export const credentials = pgTable('credentials', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  passwordHash: text('password_hash').notNull(),
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  // Set for temporary passwords handed out by an administrator: must be changed at first sign-in.
  mustChangePassword: boolean('must_change_password').notNull().default(false),
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Active tenant. Null until the user picks an institution.
    activeInstitutionId: uuid('active_institution_id'),
    membershipId: uuid('membership_id'),
    // Chosen campus (NULL = default level, see pickLevel).
    activeCampusId: uuid('active_campus_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    idleExpiresAt: timestamp('idle_expires_at', { withTimezone: true }).notNull(),
    absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    mfaVerifiedAt: timestamp('mfa_verified_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    // 'web' = browser sign-in; 'mcp' = an AI app connection (personal key), accepted only by /v1/mcp.
    kind: text('kind').notNull().default('web'),
    /** The name the person gave an AI connection ("Claude on my laptop"). */
    label: text('label'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const mfaFactors = pgTable('mfa_factors', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  secretEnc: text('secret_enc').notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  // Highest TOTP step already accepted; codes at or below it are replays.
  lastUsedStep: bigint('last_used_step', { mode: 'number' }).notNull().default(-1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const recoveryCodes = pgTable(
  'recovery_codes',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull().unique(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [index('recovery_codes_user_idx').on(t.userId)],
);

/**
 * One-time codes sent to an email address or phone (OtpService). Nothing readable is stored:
 * the destination and the code are HMAC-SHA256 under a key derived from APP_ENCRYPTION_KEY, so a
 * database leak reveals neither who was sent a code nor the code. Rows double as the durable send
 * log the 3-per-hour / 7-per-day quota counts, so the quota survives restarts and deploys.
 */
export const otpCodes = pgTable(
  'otp_codes',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    purpose: text('purpose').notNull(),
    subjectHash: text('subject_hash').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    attempts: smallint('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    /** The email could not be sent: the row does not count against the quota. */
    sendFailedAt: timestamp('send_failed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('otp_codes_subject_idx').on(t.subjectHash, t.createdAt),
    index('otp_codes_user_idx').on(t.userId, t.createdAt),
    check('otp_codes_purpose_format', sql`${t.purpose} ~ '^[a-z_]{1,40}$'`),
  ],
);
