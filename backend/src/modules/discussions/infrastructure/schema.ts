import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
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
  tenantFk,
} from '../../../platform/db/columns.js';
import { courses } from '../../courses/infrastructure/schema.js';

/** A discussion place for one course: its teacher, its enrolled students and administrators. */
export const discussionChannels = pgTable(
  'discussion_channels',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    courseId: uuid('course_id').notNull(),
    title: text('title').notNull(),
    /** Null for the General channel the system makes for each course. */
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('discussion_channels_tenant_id_key').on(t.institutionId, t.id),
    index('discussion_channels_course_idx').on(t.courseId),
    tenantFk(t, t.courseId, courses),
    memberFk(t, t.createdBy),
  ],
);

/** A question or topic (no parent, with a title) or a reply to one (parent set). Replies are one level deep. */
export const discussionPosts = pgTable(
  'discussion_posts',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    channelId: uuid('channel_id').notNull(),
    parentId: uuid('parent_id'),
    authorUserId: uuid('author_user_id').notNull(),
    title: text('title'),
    body: text('body').notNull(),
    /** The reply chosen as the answer to its question. */
    accepted: boolean('accepted').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('discussion_posts_tenant_id_key').on(t.institutionId, t.id),
    index('discussion_posts_channel_idx').on(t.channelId, t.createdAt),
    index('discussion_posts_parent_idx').on(t.parentId),
    tenantFk(t, t.channelId, discussionChannels),
    foreignKey({ columns: [t.institutionId, t.parentId], foreignColumns: [t.institutionId, t.id] }),
    memberFk(t, t.authorUserId),
    check(
      'discussion_posts_shape',
      sql`(${t.parentId} is null and ${t.title} is not null) or (${t.parentId} is not null and ${t.title} is null)`,
    ),
    check('discussion_posts_accepted', sql`not ${t.accepted} or ${t.parentId} is not null`),
  ],
);

export const discussionReactions = pgTable(
  'discussion_reactions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    postId: uuid('post_id').notNull(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.postId, t.userId, t.kind] }),
    tenantFk(t, t.postId, discussionPosts),
    memberFk(t, t.userId),
    check('discussion_reactions_kind', sql`${t.kind} in ('like', 'helpful')`),
  ],
);

/** When each person last looked at a channel; unread counts are the posts after it. */
export const channelReads = pgTable(
  'channel_reads',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    channelId: uuid('channel_id').notNull(),
    userId: uuid('user_id').notNull(),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.channelId, t.userId] }),
    tenantFk(t, t.channelId, discussionChannels),
    memberFk(t, t.userId),
  ],
);
