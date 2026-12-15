import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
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
    /** os-s6: an emergency notice reached this person even if they opted out of some channels. */
    emergency: boolean('emergency').notNull().default(false),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('notifications_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.recipientUserId),
    tenantFk(t, t.announcementId, announcements),
    index('notifications_recipient_idx').on(t.recipientUserId, t.createdAt),
    // os-s6: a message (and so a campaign) reaches a person once, even if its start runs twice.
    uniqueIndex('notifications_announcement_recipient')
      .on(t.announcementId, t.recipientUserId)
      .where(sql`${t.announcementId} is not null`),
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
    // os-s6: the dispatcher's bookkeeping. See domain/delivery.ts for the state machine.
    campaignId: uuid('campaign_id'),
    provider: text('provider'),
    attempts: smallint('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set while a worker holds it; a passed lease means the worker died mid-send. */
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    /** Sent to providers that honour one, so a retry can never send twice. */
    idempotencyKey: text('idempotency_key'),
    /** What to send, fixed when the delivery was queued: { subject?, text, template?: {...} }. */
    rendered: jsonb('rendered'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    /** An emergency notice went out although this person opted out of the channel. */
    bypassedOptOut: boolean('bypassed_opt_out').notNull().default(false),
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
      sql`${t.status} in ('queued', 'sent', 'delivered', 'failed', 'unknown', 'skipped', 'not_configured')`,
    ),
    index('notification_deliveries_due_idx')
      .on(t.status, t.nextAttemptAt)
      .where(sql`${t.status} = 'queued'`),
    index('notification_deliveries_campaign_idx').on(t.campaignId, t.status),
    uniqueIndex('notification_deliveries_ref')
      .on(t.provider, t.providerRef)
      .where(sql`${t.providerRef} is not null`),
  ],
);

/** Reusable message texts. Org level (no campus). A WhatsApp template is only usable once approved by Meta. */
export const messageTemplates = pgTable(
  'message_templates',
  {
    institutionId: tenantCol(),
    id: idCol(),
    channel: text('channel').notNull(),
    purpose: text('purpose').notNull().default('general'),
    name: text('name').notNull(),
    language: text('language').notNull().default('en'),
    subject: text('subject'),
    body: text('body').notNull(),
    /** Placeholder names in order of first appearance (WhatsApp variable i = variables[i-1]). */
    variables: text('variables').array().notNull().default(sql`'{}'`),
    /** WhatsApp only: the template's name at Meta, and what Meta said about it (set by an administrator). */
    providerTemplate: text('provider_template'),
    providerStatus: text('provider_status'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('message_templates_tenant_id_key').on(t.institutionId, t.id),
    unique('message_templates_name').on(t.institutionId, t.channel, t.name, t.language),
    check('message_templates_channel', sql`${t.channel} in ('in_app', 'email', 'sms', 'whatsapp')`),
    check(
      'message_templates_purpose',
      sql`${t.purpose} in ('general', 'fee_reminder', 'absence', 'exam', 'result', 'holiday', 'emergency')`,
    ),
    check('message_templates_language', sql`${t.language} in ('en', 'ur')`),
    check(
      'message_templates_provider_status',
      sql`${t.providerStatus} is null or ${t.providerStatus} in ('draft', 'submitted', 'approved', 'rejected')`,
    ),
  ],
);

/** A message to an audience, now or later. The unit people send, schedule, cancel and read reports on. */
export const messageCampaigns = pgTable(
  'message_campaigns',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    audience: jsonb('audience').notNull(),
    channels: text('channels').array().notNull(),
    /** Values for {event_name}, {venue}, ... typed on the Compose page. */
    vars: jsonb('vars').notNull().default(sql`'{}'::jsonb`),
    templateId: uuid('template_id'),
    whatsappTemplateId: uuid('whatsapp_template_id'),
    emergency: boolean('emergency').notNull().default(false),
    status: text('status').notNull().default('draft'),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    announcementId: uuid('announcement_id'),
    recipients: integer('recipients'),
    /** Set by the automations (daily fee reminders) so one day's run can only happen once. */
    idempotencyKey: text('idempotency_key'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('message_campaigns_tenant_id_key').on(t.institutionId, t.id),
    unique('message_campaigns_idempotency').on(t.institutionId, t.idempotencyKey),
    check(
      'message_campaigns_status',
      sql`${t.status} in ('draft', 'scheduled', 'sending', 'done', 'cancelled')`,
    ),
    check(
      'message_campaigns_kind',
      sql`${t.kind} in ('announcement', 'notice', 'class_message', 'event', 'exam', 'fee_reminder', 'attendance_alert')`,
    ),
    index('message_campaigns_status_idx').on(t.institutionId, t.status, t.scheduledAt),
  ],
);

/** A person's choice per channel. No row = receives it. In-app messages cannot be switched off. */
export const commsPreferences = pgTable(
  'comms_preferences',
  {
    institutionId: tenantCol(),
    userId: uuid('user_id').notNull(),
    channel: text('channel').notNull(),
    optedOut: boolean('opted_out').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.userId, t.channel] }),
    memberFk(t, t.userId),
    check('comms_preferences_channel', sql`${t.channel} in ('email', 'sms', 'whatsapp')`),
  ],
);

/** Which provider carries a channel for this institute, and its non-secret settings. Secrets live in provider_credentials. */
export const commsChannelSettings = pgTable(
  'comms_channel_settings',
  {
    institutionId: tenantCol(),
    channel: text('channel').notNull(),
    provider: text('provider').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    config: jsonb('config').notNull().default(sql`'{}'::jsonb`),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.channel] }),
    check('comms_channel_settings_channel', sql`${t.channel} in ('email', 'sms', 'whatsapp')`),
  ],
);

/** One row per institute: the automations. Days are offsets from a voucher's due date. */
export const commsSettings = pgTable('comms_settings', {
  institutionId: tenantCol().primaryKey(),
  feeBeforeDays: smallint('fee_before_days').array().notNull().default(sql`'{}'`),
  feeAfterDays: smallint('fee_after_days').array().notNull().default(sql`'{}'`),
  feeChannels: text('fee_channels').array().notNull().default(sql`'{}'`),
  absenceChannels: text('absence_channels').array().notNull().default(sql`'{}'`),
  /** WhatsApp needs an approved template per automation. */
  feeWhatsappTemplateId: uuid('fee_whatsapp_template_id'),
  absenceWhatsappTemplateId: uuid('absence_whatsapp_template_id'),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
