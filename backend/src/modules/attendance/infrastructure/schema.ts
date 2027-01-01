import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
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
} from '../../../platform/db/columns.js';
import { courses, enrollments } from '../../courses/infrastructure/schema.js';

export const attendance = pgTable(
  'attendance',
  {
    institutionId: uuid('institution_id').notNull(),
    campusId: campusCol(),
    courseId: uuid('course_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    onDate: date('on_date').notNull(),
    status: text('status').notNull(),
    markedBy: uuid('marked_by').notNull(),
    markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.courseId, t.studentUserId, t.onDate] }),
    check('attendance_status_valid', sql`${t.status} in ('present', 'absent', 'late', 'leave')`),
    foreignKey({
      columns: [t.institutionId, t.courseId],
      foreignColumns: [courses.institutionId, courses.id],
    }),
    // Only students enrolled in the course can have attendance for it.
    foreignKey({
      columns: [t.courseId, t.studentUserId],
      foreignColumns: [enrollments.courseId, enrollments.studentUserId],
    }),
  ],
);

/**
 * A staff member's enrolled face (spec 2026-12-05): the SFace template (128 numbers) and one front
 * reference photo. Locked once enrolled; the Owner grants one re-scan at a time. Never sent to a browser.
 */
export const staffFaces = pgTable(
  'staff_faces',
  {
    institutionId: tenantCol(),
    userId: uuid('user_id').notNull(),
    template: real('template').array().notNull(),
    photoKey: text('photo_key'),
    consentAt: timestamp('consent_at', { withTimezone: true }).notNull(),
    enrolledAt: timestamp('enrolled_at', { withTimezone: true }).notNull().defaultNow(),
    rescansAllowed: integer('rescans_allowed').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.userId] }),
    memberFk(t, t.userId),
    check('staff_faces_template', sql`array_length(${t.template}, 1) = 128`),
    check('staff_faces_rescans', sql`${t.rescansAllowed} between 0 and 1`),
  ],
);

/** Every refused face check-in, with its front-frame selfie (kept 90 days). */
export const checkInAttempts = pgTable(
  'check_in_attempts',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    reason: text('reason').notNull(),
    photoKey: text('photo_key'),
    createdAt: createdAt(),
  },
  (t) => [
    memberFk(t, t.userId),
    index('check_in_attempts_user_time').on(t.institutionId, t.userId, t.createdAt),
  ],
);

/**
 * Student phone use in school hours (spec 2026-12-05 part B): one row per student per day.
 * Raw coordinates are never stored; only inside/outside, distance and accuracy. Kept 90 days.
 */
export const phoneSightings = pgTable(
  'phone_sightings',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol().primaryKey(),
    studentUserId: uuid('student_user_id').notNull(),
    onDate: date('on_date').notNull(),
    firstSeen: timestamp('first_seen', { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull().defaultNow(),
    count: integer('count').notNull().default(1),
    sessionIds: uuid('session_ids').array().notNull().default(sql`'{}'`),
    deviceId: text('device_id'),
    onWifi: boolean('on_wifi').notNull().default(false),
    /** inside | outside | denied | unavailable | none (the most telling reading of the day). */
    location: text('location').notNull().default('none'),
    distanceM: integer('distance_m'),
    accuracyM: integer('accuracy_m'),
    /** The page itself reported (device id known); server-only sightings wait for it briefly. */
    pageSeen: boolean('page_seen').notNull().default(false),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
    /** collected (phone taken) | school_device; set when an administrator closes the alert. */
    closedAs: text('closed_as'),
    closedBy: uuid('closed_by'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    memberFk(t, t.studentUserId),
    unique('phone_sightings_student_day').on(t.institutionId, t.studentUserId, t.onDate),
    index('phone_sightings_day').on(t.institutionId, t.onDate),
    check(
      'phone_sightings_location',
      sql`${t.location} in ('inside', 'outside', 'denied', 'unavailable', 'none')`,
    ),
    check(
      'phone_sightings_closed',
      sql`${t.closedAs} is null or ${t.closedAs} in ('collected', 'school_device')`,
    ),
  ],
);

/** Devices once marked as the school's own. Unused since the phone alerts were removed; kept with the data. */
export const schoolDevices = pgTable(
  'school_devices',
  {
    institutionId: tenantCol(),
    deviceId: text('device_id').notNull(),
    addedBy: uuid('added_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.deviceId] }),
    check('school_devices_id', sql`length(${t.deviceId}) between 8 and 64`),
  ],
);
