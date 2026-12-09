import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  integer,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../../identity/infrastructure/schema.js';

/**
 * A group of institutes (schools, colleges) under one Super Admin and one subscription (migration
 * 0039). Every institution belongs to one; a single school is a one-institute organization. Each
 * institution stays its own tenant (RLS boundary); the organization only groups them.
 */
export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The organization's Super Admins. Each also holds the Owner role in every institute of it. */
export const organizationAdmins = pgTable(
  'organization_admins',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);

export const institutions = pgTable(
  'institutions',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    // Filled by a trigger when left out (a new organization of one), so every creation path has one.
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    slug: text('slug').notNull().unique(),
    legalName: text('legal_name').notNull(),
    type: text('type').notNull().default('school'),
    country: text('country').notNull().default('PK'),
    status: text('status').notNull().default('pending'),
    // Reserved so a large tenant can later be routed to a dedicated database.
    dataPlane: text('data_plane').notNull().default('shared'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('institutions_slug_format', sql`${t.slug} ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'`),
    check(
      'institutions_status_valid',
      sql`${t.status} in ('pending', 'active', 'suspended', 'archived', 'deletion_scheduled')`,
    ),
    check(
      'institutions_type_valid',
      sql`${t.type} in ('school', 'college', 'academy', 'tuition_center', 'institute', 'other')`,
    ),
  ],
);

/** Spec §3.1. A branch of one institution; archived campuses keep their data. */
export const campuses = pgTable(
  'campuses',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    name: text('name').notNull(),
    code: text('code').notNull(),
    address: text('address'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // Attendance security (spec 2026-12-05): school boundary, school networks and hours.
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    radiusM: integer('radius_m').notNull().default(150),
    /** IPv4 exact, IPv6 as its /64 (ipKey). */
    wifiIps: text('wifi_ips').array().notNull().default(sql`'{}'`),
    requireWifi: boolean('require_wifi').notNull().default(false),
    staffArriveBy: time('staff_arrive_by'),
    lateGraceMin: integer('late_grace_min').notNull().default(0),
    schoolStarts: time('school_starts'),
    schoolEnds: time('school_ends'),
  },
  (t) => [
    check('campuses_radius', sql`${t.radiusM} between 50 and 1000`),
    check('campuses_grace', sql`${t.lateGraceMin} between 0 and 240`),
    check(
      'campuses_point',
      sql`(${t.lat} is null) = (${t.lng} is null) and (${t.lat} is null or (${t.lat} between -90 and 90 and ${t.lng} between -180 and 180))`,
    ),
    unique('campuses_tenant_id_key').on(t.institutionId, t.id),
    unique('campuses_tenant_code_key').on(t.institutionId, t.code),
    check('campuses_status_valid', sql`${t.status} in ('active', 'archived')`),
    check('campuses_code_format', sql`${t.code} ~ '^[a-z0-9][a-z0-9-]{0,30}$'`),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('memberships_tenant_id_key').on(t.institutionId, t.id),
    unique('memberships_tenant_user_key').on(t.institutionId, t.userId),
    check(
      'memberships_status_valid',
      sql`${t.status} in ('invited', 'active', 'suspended', 'removed', 'pending_payment', 'alumni')`,
    ),
  ],
);

export const platformAuditLog = pgTable('platform_audit_log', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  reason: text('reason').notNull(),
  targetInstitutionId: uuid('target_institution_id'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});
