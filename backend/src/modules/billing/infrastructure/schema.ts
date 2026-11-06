import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, idCol, tenantCol } from '../../../platform/db/columns.js';

/**
 * Plans and prices are platform data (no institution_id): the app can read them, only the platform
 * role changes them. Pricing lives here, never in code, so it can change without a release.
 */
export const plans = pgTable('plans', {
  id: idCol().primaryKey(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  /** Feature keys the plan includes, e.g. online_tests, training. */
  features: text('features').array().notNull().default(sql`'{}'`),
  limits: jsonb('limits').notNull().default(sql`'{}'`),
  active: boolean('active').notNull().default(true),
});

/** Per-student price rules, effective-dated. Old rows are kept; the newest effective row applies. */
export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: idCol().primaryKey(),
    effectiveFrom: date('effective_from').notNull(),
    currency: text('currency').notNull().default('PKR'),
    enrollmentFeeMinor: integer('enrollment_fee_minor').notNull(),
    monthlyFeeMinor: integer('monthly_fee_minor').notNull(),
    monthlyMinMinor: integer('monthly_min_minor').notNull(),
    monthlyMaxMinor: integer('monthly_max_minor').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'pricing_rules_range',
      sql`${t.monthlyFeeMinor} between ${t.monthlyMinMinor} and ${t.monthlyMaxMinor}`,
    ),
  ],
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    institutionId: tenantCol().primaryKey(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id),
    status: text('status').notNull().default('trial'),
    trialEndsOn: date('trial_ends_on'),
    renewsOn: date('renews_on'),
    requestedPlanId: uuid('requested_plan_id').references(() => plans.id),
    startedOn: date('started_on').notNull().default(sql`current_date`),
  },
  (t) => [
    check('subscriptions_status', sql`${t.status} in ('trial', 'active', 'past_due', 'cancelled')`),
  ],
);

export const subscriptionEvents = pgTable('subscription_events', {
  institutionId: tenantCol(),
  id: idCol().primaryKey(),
  event: text('event').notNull(),
  detail: jsonb('detail'),
  actor: text('actor').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});
