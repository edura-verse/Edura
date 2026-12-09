import { sql } from 'drizzle-orm';
import {
  bigint,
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

const at = (name: string) => timestamp(name, { withTimezone: true });

/**
 * An online class run by its host (a teacher). The join code only finds the meeting: every join is
 * checked against meeting_invites. Room settings live here so they survive a restart; who is in the
 * room right now lives in memory (application/room.ts).
 */
export const meetings = pgTable(
  'meetings',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    hostUserId: uuid('host_user_id').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    startsAt: at('starts_at').notNull(),
    /** Planned length in minutes; informational (the host ends the meeting). */
    durationMin: smallint('duration_min'),
    status: text('status').notNull().default('scheduled'),
    /** 128 random bits, base64url. Finds the meeting; never grants access on its own. */
    joinCode: text('join_code').notNull(),
    /** What the host picked ({sections, classes, students} ids), shown on the meeting page. */
    audience: jsonb('audience').notNull().default(sql`'{}'`),
    locked: boolean('locked').notNull().default(false),
    waitingRoom: boolean('waiting_room').notNull().default(false),
    chatOpen: boolean('chat_open').notNull().default(true),
    boardOpen: boolean('board_open').notNull().default(false),
    /** Collaborative whiteboard: students may draw. */
    boardEdit: boolean('board_edit').notNull().default(false),
    /** The board folded up to board_seq; meeting_board_ops holds the changes after it. */
    board: jsonb('board').notNull().default(sql`'{}'`),
    boardSeq: bigint('board_seq', { mode: 'number' }).notNull().default(0),
    remindedAt: at('reminded_at'),
    startedAt: at('started_at'),
    endedAt: at('ended_at'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('meetings_tenant_id_key').on(t.institutionId, t.id),
    unique('meetings_join_code_key').on(t.joinCode),
    index('meetings_host_idx').on(t.hostUserId, t.startsAt),
    memberFk(t, t.hostUserId),
    check('meetings_status', sql`${t.status} in ('scheduled', 'live', 'ended', 'cancelled')`),
    check('meetings_title', sql`length(${t.title}) between 1 and 120`),
    check('meetings_duration', sql`${t.durationMin} is null or ${t.durationMin} between 5 and 600`),
  ],
);

/** The students a meeting is for, resolved once from the host's picks (one row each, no duplicates). */
export const meetingInvites = pgTable(
  'meeting_invites',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    meetingId: uuid('meeting_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** Set while the student is banned: refused on every join, whatever the link. */
    bannedAt: at('banned_at'),
    bannedBy: uuid('banned_by'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.meetingId, t.userId] }),
    index('meeting_invites_user_idx').on(t.userId),
    tenantFk(t, t.meetingId, meetings),
    memberFk(t, t.userId),
    memberFk(t, t.bannedBy),
  ],
);

/** One row per person per meeting; a reconnect updates it rather than adding another. */
export const meetingAttendance = pgTable(
  'meeting_attendance',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    meetingId: uuid('meeting_id').notNull(),
    userId: uuid('user_id').notNull(),
    firstJoinedAt: at('first_joined_at').notNull(),
    lastJoinedAt: at('last_joined_at').notNull(),
    lastLeftAt: at('last_left_at'),
    seconds: integer('seconds').notNull().default(0),
    joins: integer('joins').notNull().default(1),
    removed: boolean('removed').notNull().default(false),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.meetingId, t.userId] }),
    tenantFk(t, t.meetingId, meetings),
    memberFk(t, t.userId),
  ],
);

export const meetingMessages = pgTable(
  'meeting_messages',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    meetingId: uuid('meeting_id').notNull(),
    senderUserId: uuid('sender_user_id').notNull(),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    index('meeting_messages_meeting_idx').on(t.meetingId, t.createdAt),
    tenantFk(t, t.meetingId, meetings),
    memberFk(t, t.senderUserId),
    check('meeting_messages_body', sql`length(${t.body}) between 1 and 1000`),
  ],
);

/** Whiteboard changes in the order the server accepted them (seq), after meetings.board_seq. */
export const meetingBoardOps = pgTable(
  'meeting_board_ops',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    meetingId: uuid('meeting_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    authorUserId: uuid('author_user_id').notNull(),
    op: jsonb('op').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.meetingId, t.seq] }),
    tenantFk(t, t.meetingId, meetings),
    memberFk(t, t.authorUserId),
  ],
);

/**
 * A recording made in the host's browser and uploaded straight to R2 (bucket edura-recordings) in
 * 5 MiB parts. Watchable until expires_at (72 h after the meeting or the recording ends, the later);
 * then the hourly sweep deletes the object and the captions, and the row stays as a small record.
 */
export const meetingRecordings = pgTable(
  'meeting_recordings',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    meetingId: uuid('meeting_id').notNull(),
    startedAt: at('started_at').notNull().defaultNow(),
    stoppedAt: at('stopped_at'),
    /** Null while recording: it can't be watched yet. */
    expiresAt: at('expires_at'),
    status: text('status').notNull().default('recording'),
    /** `<institutionId>/<recordingId>` in the recordings bucket. */
    objectKey: text('object_key').notNull(),
    uploadId: text('upload_id').notNull(),
    /** Highest part number handed out. */
    parts: integer('parts').notNull().default(0),
    bytes: bigint('bytes', { mode: 'number' }),
    /** When the last part link was handed out: a quiet upload is finished by the sweep. */
    lastPartAt: at('last_part_at'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('meeting_recordings_tenant_id_key').on(t.institutionId, t.id),
    index('meeting_recordings_meeting_idx').on(t.meetingId, t.startedAt),
    tenantFk(t, t.meetingId, meetings),
    check(
      'meeting_recordings_status',
      sql`${t.status} in ('recording', 'ready', 'deleted', 'failed')`,
    ),
  ],
);

/** One spoken sentence while a recording ran. at_ms: server time since the recording started. */
export const meetingCaptions = pgTable(
  'meeting_captions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    recordingId: uuid('recording_id').notNull(),
    atMs: integer('at_ms').notNull(),
    userId: uuid('user_id').notNull(),
    /** The speaker's name when they spoke, from the signed-in account (never from the browser). */
    name: text('name').notNull(),
    text: text('text').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    index('meeting_captions_recording_idx').on(t.recordingId, t.atMs),
    tenantFk(t, t.recordingId, meetingRecordings),
    memberFk(t, t.userId),
    check('meeting_captions_text', sql`length(${t.text}) between 1 and 500`),
  ],
);
