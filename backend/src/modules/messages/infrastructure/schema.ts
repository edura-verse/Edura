import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, idCol, memberFk, tenantCol, tenantFk } from '../../../platform/db/columns.js';

/**
 * Direct messages are private to the two people in them. These tables belong to the organization
 * (a conversation can span campuses) and are protected by a second row-level rule: a row is
 * visible only to its participants (see the migration), so no query can read someone else's.
 */
export const dmThreads = pgTable(
  'dm_threads',
  {
    institutionId: tenantCol(),
    id: idCol(),
    /** Always the smaller of the two ids, so a pair has one thread. */
    userA: uuid('user_a').notNull(),
    userB: uuid('user_b').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('dm_threads_tenant_id_key').on(t.institutionId, t.id),
    unique('dm_threads_pair').on(t.institutionId, t.userA, t.userB),
    memberFk(t, t.userA),
    memberFk(t, t.userB),
    check('dm_threads_order', sql`${t.userA} < ${t.userB}`),
  ],
);

export const dmMessages = pgTable(
  'dm_messages',
  {
    institutionId: tenantCol(),
    id: idCol(),
    threadId: uuid('thread_id').notNull(),
    senderUserId: uuid('sender_user_id').notNull(),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    index('dm_messages_thread_idx').on(t.threadId, t.createdAt),
    tenantFk(t, t.threadId, dmThreads),
    memberFk(t, t.senderUserId),
    check('dm_messages_body', sql`length(btrim(${t.body})) > 0`),
  ],
);

export const dmReads = pgTable(
  'dm_reads',
  {
    institutionId: tenantCol(),
    threadId: uuid('thread_id').notNull(),
    userId: uuid('user_id').notNull(),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.userId] }),
    tenantFk(t, t.threadId, dmThreads),
    memberFk(t, t.userId),
  ],
);
