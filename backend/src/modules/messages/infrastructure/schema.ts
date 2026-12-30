import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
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

/**
 * Files sent in chats. An organization table like the conversations (a chat can span campuses);
 * the migration lets only the uploader, the people who can see a message carrying the file, and
 * super-admin review read a row. The bytes live in the file store under `storage_key`.
 */
export const dmFiles = pgTable(
  'dm_files',
  {
    institutionId: tenantCol(),
    id: idCol(),
    uploadedBy: uuid('uploaded_by').notNull(),
    /** Decided from the file's own bytes, never from its name. */
    kind: text('kind').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    originalName: text('original_name').notNull(),
    storageKey: text('storage_key').notNull(),
    /** Voice messages: length in seconds, as measured by the recording browser. */
    durationS: integer('duration_s'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('dm_files_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.uploadedBy),
    check('dm_files_kind', sql`${t.kind} in ('image', 'video', 'audio', 'voice', 'doc')`),
    check('dm_files_size', sql`${t.sizeBytes} > 0`),
    check('dm_files_duration', sql`${t.durationS} is null or ${t.durationS} between 0 and 300`),
  ],
);

export const dmMessages = pgTable(
  'dm_messages',
  {
    institutionId: tenantCol(),
    id: idCol(),
    threadId: uuid('thread_id').notNull(),
    senderUserId: uuid('sender_user_id').notNull(),
    /** The caption when the message carries a file (may then be empty). */
    body: text('body').notNull(),
    fileId: uuid('file_id'),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    index('dm_messages_thread_idx').on(t.threadId, t.createdAt),
    tenantFk(t, t.threadId, dmThreads),
    memberFk(t, t.senderUserId),
    tenantFk(t, t.fileId, dmFiles),
    unique('dm_messages_file').on(t.fileId),
    check('dm_messages_body', sql`length(btrim(${t.body})) > 0 or ${t.fileId} is not null`),
  ],
);

export const dmReads = pgTable(
  'dm_reads',
  {
    institutionId: tenantCol(),
    threadId: uuid('thread_id').notNull(),
    userId: uuid('user_id').notNull(),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
    /** Up to when this person's Edura has received the conversation (the grey double tick). */
    lastDeliveredAt: timestamp('last_delivered_at', { withTimezone: true })
      .notNull()
      .default(sql`'epoch'`),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.userId] }),
    tenantFk(t, t.threadId, dmThreads),
    memberFk(t, t.userId),
  ],
);

/**
 * A person's own list for messaging (a sports team, a trip, a committee), for what no class or role
 * covers (migration 0081). Only its maker sees and uses it.
 */
export const messageGroups = pgTable(
  'message_groups',
  {
    institutionId: tenantCol(),
    id: idCol(),
    name: text('name').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('message_groups_tenant_id_key').on(t.institutionId, t.id),
    unique('message_groups_name').on(t.institutionId, t.createdBy, t.name),
    memberFk(t, t.createdBy),
  ],
);

export const messageGroupMembers = pgTable(
  'message_group_members',
  {
    institutionId: tenantCol(),
    groupId: uuid('group_id').notNull(),
    userId: uuid('user_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    tenantFk(t, t.groupId, messageGroups).onDelete('cascade'),
    memberFk(t, t.userId).onDelete('cascade'),
  ],
);
