import { bigint, date, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

/**
 * What the AI provider was asked and what it is estimated to have cost: one counter row per day
 * (UTC), feature and model. Counters only, never a question or an answer, and no tenant column, so
 * this is platform data: the API adds to it, Edura's internal portal reads it.
 */
export const aiUsage = pgTable(
  'ai_usage',
  {
    day: date('day').notNull(),
    /** Which part of Edura asked, e.g. `rahbar`. */
    feature: text('feature').notNull(),
    model: text('model').notNull(),
    /** Calls that reached the provider and were answered. */
    requests: integer('requests').notNull().default(0),
    /** Answers reused from the cache: no call, no cost. */
    cacheHits: integer('cache_hits').notNull().default(0),
    errors: integer('errors').notNull().default(0),
    /** Calls not made because a spending or per-minute limit was reached. */
    blocked: integer('blocked').notNull().default(0),
    inputTokens: bigint('input_tokens', { mode: 'number' }).notNull().default(0),
    outputTokens: bigint('output_tokens', { mode: 'number' }).notNull().default(0),
    /** Estimate from list prices, in millionths of a US dollar. */
    costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.feature, t.model] })],
);
