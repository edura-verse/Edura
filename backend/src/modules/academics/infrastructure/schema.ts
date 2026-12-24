import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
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
import { institutions, orgPaymentDetails } from '../../tenancy/infrastructure/schema.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** One row per institution: profile and academic/locale configuration. */
export const institutionSettings = pgTable(
  'institution_settings',
  {
    institutionId: uuid('institution_id')
      .primaryKey()
      .references(() => institutions.id),
    displayName: text('display_name'),
    address: text('address'),
    /** Asked at registration (2026-12-09) so Edura knows where each organization is. */
    city: text('city'),
    phone: text('phone'),
    email: text('email'),
    timezone: text('timezone').notNull().default('Asia/Karachi'),
    currency: text('currency').notNull().default('PKR'),
    locale: text('locale').notNull().default('en'),
    brandColor: text('brand_color'),
    // Printed on fee vouchers (bank details moved to org_payment_details, 0054). The logo is a PNG or JPEG of at most 500 KB (checked on upload).
    logo: bytea('logo'),
    logoType: text('logo_type'),
    /**
     * True from sign-up until the owner saves the organization's branding (migration 0075): the web
     * app then holds the owner on the Branding screen. False for every organization that already exists.
     */
    brandingPending: boolean('branding_pending').notNull().default(false),
    /**
     * A domain the organization owns (zenithofficial.com): its people can also sign in at
     * edura.<domain>. Lower-case; live only once `customDomainVerifiedAt` is set, which happens when the
     * token below has been found in a DNS TXT record at the domain (migration 0076).
     */
    customDomain: text('custom_domain'),
    customDomainToken: text('custom_domain_token'),
    customDomainVerifiedAt: timestamp('custom_domain_verified_at', { withTimezone: true }),
    /** Where this institute's families pay; null = the organization default (migration 0054). */
    paymentDetailId: uuid('payment_detail_id').references(() => orgPaymentDetails.id, {
      onDelete: 'set null',
    }),
    passingPercent: integer('passing_percent').notNull().default(40),
    libraryFinePerDayMinor: integer('library_fine_per_day_minor').notNull().default(500),
    /** ISO weekdays 1 = Monday ... 7 = Sunday. */
    workingDays: smallint('working_days').array().notNull().default(sql`'{1,2,3,4,5,6}'`),
    /** Class leaderboard weights per part (spec 2026-12-08); the parts a class has no data for drop out. */
    leaderboardWeights: jsonb('leaderboard_weights')
      .notNull()
      .default(
        sql`'{"exams":30,"tests":20,"quizzes":15,"attendance":15,"homework":10,"behaviour":10}'::jsonb`,
      ),
    /** The built-in template pathway certificates print with. */
    certificateTemplate: text('certificate_template').notNull().default('classic-navy'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'institution_settings_custom_domain_format',
      sql`${t.customDomain} IS NULL OR ${t.customDomain} ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'`,
    ),
    uniqueIndex('institution_settings_custom_domain_verified')
      .on(t.customDomain)
      .where(sql`${t.customDomainVerifiedAt} IS NOT NULL`),
  ],
);

export const academicSessions = pgTable(
  'academic_sessions',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    name: text('name').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    isCurrent: boolean('is_current').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('academic_sessions_tenant_id_key').on(t.institutionId, t.id),
    unique('academic_sessions_tenant_name_key')
      .on(t.institutionId, t.campusId, t.name)
      .nullsNotDistinct(),
    check('academic_sessions_dates', sql`${t.endsOn} > ${t.startsOn}`),
    // One current session per campus, and one shared organization default (campus NULL).
    uniqueIndex('academic_sessions_one_current')
      .on(
        t.institutionId,
        sql`coalesce(${t.campusId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${t.isCurrent}`),
  ],
);

export const terms = pgTable(
  'terms',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    sessionId: uuid('session_id').notNull(),
    name: text('name').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    isCurrent: boolean('is_current').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('terms_tenant_id_key').on(t.institutionId, t.id),
    unique('terms_session_name_key').on(t.sessionId, t.name),
    tenantFk(t, t.sessionId, academicSessions),
    check('terms_dates', sql`${t.endsOn} > ${t.startsOn}`),
    uniqueIndex('terms_one_current')
      .on(
        t.institutionId,
        sql`coalesce(${t.campusId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${t.isCurrent}`),
  ],
);

export const sections = pgTable(
  'sections',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    // The academic year this section belongs to; NULL only for rows made before years existed.
    sessionId: uuid('session_id'),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('sections_tenant_id_key').on(t.institutionId, t.id),
    unique('sections_tenant_name_key')
      .on(t.institutionId, t.campusId, t.sessionId, t.name)
      .nullsNotDistinct(),
    tenantFk(t, t.sessionId, academicSessions),
  ],
);

/** The class ladder a promotion climbs: index = classes.level. */
export const CLASS_LEVELS = [
  'PG',
  'Nursery',
  'KG',
  ...Array.from({ length: 12 }, (_, i) => `Grade ${i + 1}`),
] as const;

export const classes = pgTable(
  'classes',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    // Same year as its section; each year has its own classes, so history keeps its class names.
    sessionId: uuid('session_id'),
    sectionId: uuid('section_id').notNull(),
    name: text('name').notNull(),
    // Place on the PG..Grade 12 ladder (see CLASS_LEVELS); NULL for a custom class. Promotion is level + 1.
    level: smallint('level'),
    capacity: integer('capacity'),
    classTeacherUserId: uuid('class_teacher_user_id'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('classes_tenant_id_key').on(t.institutionId, t.id),
    // The same class name may repeat across sections (Grade 1 in A and in B), not within one.
    unique('classes_tenant_name_key')
      .on(t.institutionId, t.campusId, t.sessionId, t.sectionId, t.name)
      .nullsNotDistinct(),
    tenantFk(t, t.sessionId, academicSessions),
    tenantFk(t, t.sectionId, sections),
    memberFk(t, t.classTeacherUserId),
    check('classes_capacity_positive', sql`${t.capacity} is null or ${t.capacity} > 0`),
    check('classes_level_range', sql`${t.level} is null or ${t.level} between 0 and 14`),
  ],
);

export const subjects = pgTable(
  'subjects',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    name: text('name').notNull(),
    code: text('code'),
    category: text('category'),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('subjects_tenant_id_key').on(t.institutionId, t.id),
    unique('subjects_tenant_name_key').on(t.institutionId, t.campusId, t.name).nullsNotDistinct(),
  ],
);

/** Which subjects a class studies, and who teaches each. */
export const classSubjects = pgTable(
  'class_subjects',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    classId: uuid('class_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    teacherUserId: uuid('teacher_user_id'),
    // os-s7: what the timetable generator needs. 0 = not scheduled by the generator.
    periodsPerWeek: smallint('periods_per_week').notNull().default(0),
    /** null = no special room (the class stays in its own); else classroom / lab / computer / hall. */
    needsRoomType: text('needs_room_type'),
    /** The subject may be taught twice in a day without a quality penalty. */
    allowDouble: boolean('allow_double').notNull().default(false),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.classId, t.subjectId] }),
    tenantFk(t, t.classId, classes),
    tenantFk(t, t.subjectId, subjects),
    memberFk(t, t.teacherUserId),
    check('class_subjects_periods', sql`${t.periodsPerWeek} between 0 and 60`),
    check(
      'class_subjects_room_type',
      sql`${t.needsRoomType} is null or ${t.needsRoomType} in ('classroom', 'lab', 'computer', 'hall')`,
    ),
  ],
);

/** A student's place in a class for one session. History is kept: a new session adds a row. */
export const classEnrolments = pgTable(
  'class_enrolments',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    sessionId: uuid('session_id').notNull(),
    classId: uuid('class_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    rollNo: text('roll_no'),
    status: text('status').notNull().default('enrolled'),
    // Set by an administrator before year end: the student repeats this class's level next year.
    holdBack: boolean('hold_back').notNull().default(false),
    holdNote: text('hold_note'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('class_enrolments_tenant_id_key').on(t.institutionId, t.id),
    unique('class_enrolments_session_student_key').on(t.sessionId, t.studentUserId),
    tenantFk(t, t.sessionId, academicSessions),
    tenantFk(t, t.classId, classes),
    memberFk(t, t.studentUserId),
    check(
      'class_enrolments_status',
      sql`${t.status} in ('enrolled', 'completed', 'transferred_out')`,
    ),
    index('class_enrolments_class_idx').on(t.classId, t.sessionId),
    // A roll no. is used once per class and year among the students currently in it.
    uniqueIndex('class_enrolments_roll_key')
      .on(t.classId, t.sessionId, t.rollNo)
      .where(sql`${t.status} = 'enrolled' and ${t.rollNo} is not null`),
  ],
);

export const promotions = pgTable(
  'promotions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    studentUserId: uuid('student_user_id').notNull(),
    fromSessionId: uuid('from_session_id').notNull(),
    fromClassId: uuid('from_class_id').notNull(),
    toSessionId: uuid('to_session_id'),
    toClassId: uuid('to_class_id'),
    action: text('action').notNull(),
    note: text('note'),
    decidedBy: uuid('decided_by').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    memberFk(t, t.studentUserId),
    tenantFk(t, t.fromSessionId, academicSessions),
    tenantFk(t, t.fromClassId, classes),
    check(
      'promotions_action',
      sql`${t.action} in ('promoted', 'repeated', 'transferred', 'left', 'graduated')`,
    ),
  ],
);

export const rooms = pgTable(
  'rooms',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    name: text('name').notNull(),
    capacity: integer('capacity'),
    // os-s7: what kind of room it is (the generator matches lessons that need a lab, a hall...).
    roomType: text('room_type').notNull().default('classroom'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    check('rooms_room_type', sql`${t.roomType} in ('classroom', 'lab', 'computer', 'hall')`),
    unique('rooms_tenant_id_key').on(t.institutionId, t.id),
    // One name per campus, ignoring case: "Lab 1" and "lab 1" are the same room.
    uniqueIndex('rooms_tenant_name_key').on(t.institutionId, t.campusId, sql`lower(${t.name})`),
  ],
);

export const timetablePeriods = pgTable(
  'timetable_periods',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    periodNo: integer('period_no').notNull(),
    name: text('name').notNull(),
    startsAt: time('starts_at').notNull(),
    endsAt: time('ends_at').notNull(),
    isBreak: boolean('is_break').notNull().default(false),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('timetable_periods_tenant_id_key').on(t.institutionId, t.id),
    unique('timetable_periods_tenant_no_key')
      .on(t.institutionId, t.campusId, t.periodNo)
      .nullsNotDistinct(),
    check('timetable_periods_times', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/**
 * One class, one slot, one lesson. The three partial unique indexes ARE the conflict rules:
 * a class, a teacher and a room can each be in only one place per day and period.
 */
export const timetableEntries = pgTable(
  'timetable_entries',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    classId: uuid('class_id').notNull(),
    day: smallint('day').notNull(),
    periodId: uuid('period_id').notNull(),
    subjectId: uuid('subject_id').notNull(),
    teacherUserId: uuid('teacher_user_id'),
    roomId: uuid('room_id'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.classId, classes),
    tenantFk(t, t.periodId, timetablePeriods),
    tenantFk(t, t.subjectId, subjects),
    tenantFk(t, t.roomId, rooms),
    memberFk(t, t.teacherUserId),
    check('timetable_entries_day', sql`${t.day} between 1 and 7`),
    unique('timetable_class_slot').on(t.institutionId, t.classId, t.day, t.periodId),
    uniqueIndex('timetable_teacher_slot')
      .on(t.institutionId, t.teacherUserId, t.day, t.periodId)
      .where(sql`${t.teacherUserId} is not null`),
    uniqueIndex('timetable_room_slot')
      .on(t.institutionId, t.roomId, t.day, t.periodId)
      .where(sql`${t.roomId} is not null`),
  ],
);

export const calendarEvents = pgTable(
  'calendar_events',
  {
    institutionId: tenantCol(),
    campusId: campusDefaultCol(),
    id: idCol(),
    title: text('title').notNull(),
    category: text('category').notNull().default('event'),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    description: text('description'),
    audience: text('audience').array().notNull().default(sql`'{staff,students,guardians}'`),
    status: text('status').notNull().default('draft'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    check('calendar_events_dates', sql`${t.endsOn} >= ${t.startsOn}`),
    check('calendar_events_status', sql`${t.status} in ('draft', 'published')`),
    check(
      'calendar_events_category',
      sql`${t.category} in ('event', 'holiday', 'exam', 'meeting', 'deadline', 'other')`,
    ),
    index('calendar_events_tenant_date_idx').on(t.institutionId, t.startsOn),
  ],
);

/** Daily class attendance (separate from course attendance) with a finalisation lock per day. */
export const classAttendance = pgTable(
  'class_attendance',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    classId: uuid('class_id').notNull(),
    studentUserId: uuid('student_user_id').notNull(),
    onDate: date('on_date').notNull(),
    status: text('status').notNull(),
    markedBy: uuid('marked_by').notNull(),
    markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.classId, t.studentUserId, t.onDate] }),
    tenantFk(t, t.classId, classes),
    memberFk(t, t.studentUserId),
    check('class_attendance_status', sql`${t.status} in ('present', 'absent', 'late', 'leave')`),
    index('class_attendance_date_idx').on(t.institutionId, t.onDate),
  ],
);

export const classAttendanceDays = pgTable(
  'class_attendance_days',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    classId: uuid('class_id').notNull(),
    onDate: date('on_date').notNull(),
    finalizedBy: uuid('finalized_by').notNull(),
    finalizedAt: timestamp('finalized_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.classId, t.onDate] }),
    tenantFk(t, t.classId, classes),
  ],
);

export const staffAttendance = pgTable(
  'staff_attendance',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    userId: uuid('user_id').notNull(),
    onDate: date('on_date').notNull(),
    status: text('status').notNull(),
    checkIn: timestamp('check_in', { withTimezone: true }),
    checkOut: timestamp('check_out', { withTimezone: true }),
    recordedBy: uuid('recorded_by').notNull(),
    // Face check-in (spec 2026-12-05): minutes past arrive-by, how it was recorded, the selfie
    // (kept 90 days) and what the server saw (wifi, distance_m, accuracy_m, face_score, ip_city_km).
    minutesLate: integer('minutes_late').notNull().default(0),
    method: text('method').notNull().default('manual'),
    photoKey: text('photo_key'),
    evidence: jsonb('evidence'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.userId, t.onDate] }),
    check('staff_attendance_method', sql`${t.method} in ('face', 'manual')`),
    memberFk(t, t.userId),
    check('staff_attendance_status', sql`${t.status} in ('present', 'absent', 'late', 'leave')`),
    check(
      'staff_attendance_times',
      sql`${t.checkOut} is null or ${t.checkIn} is null or ${t.checkOut} >= ${t.checkIn}`,
    ),
  ],
);
