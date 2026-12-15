import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { idCol, tenantCol } from '../../../platform/db/columns.js';

// os-s10: reports hub. Both tables are tenant tables; campus_id NULL = whole institute (visible
// only at organization level, see enable_campus_rls(.., false) in the migration).
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const scopeCampus = () => uuid('campus_id');

/** A report sent to people on a timetable (daily / weekly / monthly, hour in Asia/Karachi). */
export const reportSchedules = pgTable(
  'report_schedules',
  {
    institutionId: tenantCol(),
    campusId: scopeCampus(),
    id: idCol().primaryKey(),
    reportKey: text('report_key').notNull(),
    title: text('title').notNull(),
    /** Report filters other than the date range (campusId, classId). */
    filters: jsonb('filters').notNull().default(sql`'{}'::jsonb`),
    /** Relative date range, worked out on each run: yesterday, last_7_days, last_30_days, this_month, last_month. */
    period: text('period').notNull().default('last_30_days'),
    frequency: text('frequency').notNull(),
    weekday: smallint('weekday'),
    dayOfMonth: smallint('day_of_month'),
    hour: smallint('hour').notNull().default(7),
    format: text('format').notNull().default('xlsx'),
    /** Staff who receive it (each must hold the report's permission when it runs). */
    recipients: uuid('recipients').array().notNull(),
    active: boolean('active').notNull().default(true),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('report_schedules_frequency', sql`${t.frequency} in ('daily', 'weekly', 'monthly')`),
    check('report_schedules_format', sql`${t.format} in ('csv', 'xlsx', 'pdf')`),
    check(
      'report_schedules_period',
      sql`${t.period} in ('yesterday', 'last_7_days', 'last_30_days', 'this_month', 'last_month')`,
    ),
    check('report_schedules_hour', sql`${t.hour} between 0 and 23`),
    check(
      'report_schedules_when',
      sql`(${t.frequency} = 'weekly') = (${t.weekday} is not null)
        and (${t.frequency} = 'monthly') = (${t.dayOfMonth} is not null)
        and (${t.weekday} is null or ${t.weekday} between 1 and 7)
        and (${t.dayOfMonth} is null or ${t.dayOfMonth} between 1 and 28)`,
    ),
    check('report_schedules_recipients', sql`cardinality(${t.recipients}) between 1 and 20`),
    index('report_schedules_due_idx').on(t.active, t.nextRunAt),
  ],
);

/** One file a schedule produced, kept 30 days. The recipients get an in-app notification linking here. */
export const reportRuns = pgTable(
  'report_runs',
  {
    institutionId: tenantCol(),
    campusId: scopeCampus(),
    id: idCol().primaryKey(),
    scheduleId: uuid('schedule_id'),
    reportKey: text('report_key').notNull(),
    title: text('title').notNull(),
    status: text('status').notNull(),
    fileName: text('file_name'),
    contentType: text('content_type'),
    content: bytea('content'),
    sizeBytes: integer('size_bytes'),
    rowCount: integer('row_count'),
    error: text('error'),
    recipients: uuid('recipients').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('report_runs_status', sql`${t.status} in ('done', 'failed')`),
    index('report_runs_schedule_idx').on(t.institutionId, t.scheduleId, t.createdAt),
  ],
);
