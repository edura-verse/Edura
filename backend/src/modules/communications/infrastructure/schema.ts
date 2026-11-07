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
import {
  campusCol,
  campusDefaultCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';
import { classes } from '../../academics/infrastructure/schema.js';

export const announcements = pgTable(
  'announcements',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    /** staff, students, guardians; or a class (classId) which reaches its students and their guardians. */
    audience: text('audience').array().notNull(),
    classId: uuid('class_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('announcements_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.classId, classes),
    check(
      'announcements_kind',
      sql`${t.kind} in ('announcement', 'notice', 'class_message', 'event', 'exam', 'fee_reminder', 'attendance_alert', 'homework')`,
    ),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    recipientUserId: uuid('recipient_user_id').notNull(),
    announcementId: uuid('announcement_id'),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    link: text('link'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('notifications_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.recipientUserId),
    tenantFk(t, t.announcementId, announcements),
    index('notifications_recipient_idx').on(t.recipientUserId, t.createdAt),
  ],
);

/** One row per channel attempt, so external delivery is always traceable. */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    notificationId: uuid('notification_id').notNull(),
    channel: text('channel').notNull(),
    status: text('status').notNull(),
    providerRef: text('provider_ref'),
    error: text('error'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.notificationId, t.channel] }),
    tenantFk(t, t.notificationId, notifications),
    check(
      'notification_deliveries_channel',
      sql`${t.channel} in ('in_app', 'email', 'sms', 'whatsapp')`,
    ),
    check(
      'notification_deliveries_status',
      sql`${t.status} in ('queued', 'delivered', 'failed', 'not_configured')`,
    ),
  ],
);
