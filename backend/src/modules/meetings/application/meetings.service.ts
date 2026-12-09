import { randomBytes } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { allowed, applyOp, type Board, type BoardOp, stamp } from './board.js';
import { type Kind, type Person, type Room, Rooms, type Send, type Settings } from './rooms.js';
import { type Sdp, Sfu } from './sfu.js';

/** Staff who may see every meeting of the campus (academics:manage), not only their own. */
export interface Who {
  student: boolean;
  all: boolean;
}

/** A reconnect within this long (page refresh, network blip, stream rollover) is the same visit. */
export const GRACE_MS = 15_000;
const REMIND_BEFORE_MS = 10 * 60_000;
const ARM_WITHIN_MS = 24 * 3600_000;
/** Whiteboard ops kept before they are folded into the meeting's board snapshot. */
const COMPACT_AFTER = 300;
const MAX_INVITES = 1000;

type MeetingRow = {
  id: string;
  institution_id: string;
  campus_id: string;
  host_user_id: string;
  title: string;
  description: string | null;
  starts_at: string;
  duration_min: number | null;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  join_code: string;
  audience: unknown;
  locked: boolean;
  waiting_room: boolean;
  chat_open: boolean;
  board_open: boolean;
  board_edit: boolean;
  reminded_at: string | null;
  started_at: string | null;
};

export interface CreateInput {
  title: string;
  description?: string;
  /** Start now (live at once) or at startsAt. */
  now: boolean;
  startsAt?: string;
  durationMin?: number;
  sectionIds: string[];
  classIds: string[];
  studentIds: string[];
  waitingRoom?: boolean;
}

export type HostAction =
  | { action: 'admit' | 'reject' | 'mute' | 'remove' | 'ban' | 'unban'; userId: string }
  | { action: 'share_allow' | 'share_deny'; userId: string }
  | { action: 'mute_all' | 'share_stop' | 'end' }
  | {
      action: 'lock' | 'waiting_room' | 'chat' | 'board' | 'board_edit';
      on: boolean;
    };

const SETTING_COLUMN = {
  lock: ['locked', 'locked'],
  waiting_room: ['waitingRoom', 'waiting_room'],
  chat: ['chatOpen', 'chat_open'],
  board: ['boardOpen', 'board_open'],
  board_edit: ['boardEdit', 'board_edit'],
} as const;

/**
 * Live Meetings: online classes with video (Cloudflare Realtime), a shared whiteboard and chat.
 * Every action is checked here against the signed-in person: the host is meetings.host_user_id,
 * students are the meeting's invites (minus bans). Nothing the browser says about who it is counts.
 */
@Injectable()
export class MeetingsService implements OnModuleDestroy {
  readonly rooms = new Rooms();
  private readonly reminders = new Map<string, ReturnType<typeof setTimeout>>();
  /** GRACE_MS; tests shorten it. */
  graceMs = GRACE_MS;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Sfu) private readonly sfu: Sfu,
  ) {}

  onModuleDestroy(): void {
    for (const t of this.reminders.values()) clearTimeout(t);
    for (const room of this.rooms.all.values())
      for (const p of room.people.values()) {
        clearTimeout(p.leaving);
        this.rooms.endStreams(room, p.userId);
      }
  }

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  get videoEnabled(): boolean {
    return this.sfu.enabled;
  }

  // ── Choosing who is invited ──────────────────────────────────────────────

  /** The classes this person may invite (their own, or all with academics:manage) and their students. */
  private async allowedAudience(tx: Tx, a: Actor, all: boolean) {
    const classes = (
      await tx.execute<{ id: string; name: string; section_id: string; section: string }>(sql`
        select c.id, c.name, s.id as section_id, s.name as section
        from classes c join sections s on s.id = c.section_id
        left join academic_sessions x on x.id = c.session_id
        where (c.session_id is null or x.is_current) and (${all}
          or c.class_teacher_user_id = ${a.userId}
          or exists (select 1 from class_subjects cs where cs.class_id = c.id and cs.teacher_user_id = ${a.userId})
          or exists (select 1 from courses co where co.class_id = c.id and co.teacher_user_id = ${a.userId}))
        order by s.sort_order, s.name, c.name`)
    ).rows;
    if (!classes.length) return { classes: [], students: [] };
    const ids = inList(classes.map((c) => c.id));
    // A class's students: placed in it this year, or enrolled in one of its courses.
    const pairs = (
      await tx.execute<{ user_id: string; name: string; class_id: string }>(sql`
        select distinct k.sid as user_id, u.display_name as name, k.class_id from (
          select e.student_user_id as sid, e.class_id from class_enrolments e
            join academic_sessions x on x.id = e.session_id and x.is_current
            where e.status = 'enrolled' and e.class_id in (${ids})
          union
          select en.student_user_id, co.class_id from enrollments en join courses co on co.id = en.course_id
            where co.class_id in (${ids})
        ) k join users u on u.id = k.sid
        join memberships m on m.user_id = k.sid and m.status = 'active'
        order by u.display_name`)
    ).rows;
    const students = new Map<string, string>();
    for (const p of pairs) students.set(p.user_id, p.name);
    return {
      classes: classes.map((c) => ({
        id: c.id,
        name: c.name,
        sectionId: c.section_id,
        section: c.section,
        studentIds: pairs.filter((p) => p.class_id === c.id).map((p) => p.user_id),
      })),
      students: [...students].map(([userId, name]) => ({ userId, name })),
    };
  }

  audience(a: Actor, all: boolean) {
    return this.tenant(a, (tx) => this.allowedAudience(tx, a, all));
  }

  /** Resolves the host's picks into one list of students: whole sections, classes, and individuals. */
  static resolve(
    allowedClasses: { id: string; sectionId: string; studentIds: string[] }[],
    allowedStudents: Set<string>,
    pick: Pick<CreateInput, 'sectionIds' | 'classIds' | 'studentIds'>,
  ): string[] {
    const byId = new Map(allowedClasses.map((c) => [c.id, c]));
    const out = new Set<string>();
    for (const sid of pick.sectionIds) {
      const inSection = allowedClasses.filter((c) => c.sectionId === sid);
      if (!inSection.length) throw new AppError('RESOURCE_NOT_FOUND');
      for (const c of inSection) for (const s of c.studentIds) out.add(s);
    }
    for (const cid of pick.classIds) {
      const c = byId.get(cid);
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      for (const s of c.studentIds) out.add(s);
    }
    for (const s of pick.studentIds) {
      if (!allowedStudents.has(s)) throw new AppError('RESOURCE_NOT_FOUND');
      out.add(s);
    }
    return [...out];
  }

  // ── Meetings ─────────────────────────────────────────────────────────────

  create(a: Actor, all: boolean, input: CreateInput) {
    if (!('campusId' in a.campus)) throw new AppError('CAMPUS_NOT_SELECTED');
    const campusId = a.campus.campusId;
    return this.tenant(a, async (tx) => {
      const aud = await this.allowedAudience(tx, a, all);
      const invited = MeetingsService.resolve(
        aud.classes,
        new Set(aud.students.map((s) => s.userId)),
        input,
      );
      if (!invited.length) throw new AppError('MEETING_NO_STUDENTS');
      if (invited.length > MAX_INVITES) throw new AppError('VALIDATION_FAILED');
      const startsAt = input.now ? new Date() : new Date(input.startsAt ?? '');
      if (Number.isNaN(startsAt.getTime())) throw new AppError('VALIDATION_FAILED');
      const code = randomBytes(16).toString('base64url');
      const audience = {
        sections: input.sectionIds,
        classes: input.classIds,
        students: input.studentIds,
      };
      const [m] = (
        await tx.execute<MeetingRow>(sql`
          insert into meetings (institution_id, campus_id, host_user_id, title, description, starts_at,
            duration_min, status, join_code, audience, waiting_room, started_at)
          values (${a.institutionId}, ${campusId}, ${a.userId}, ${input.title}, ${input.description ?? null},
            ${startsAt.toISOString()}, ${input.durationMin ?? null}, ${input.now ? 'live' : 'scheduled'}, ${code},
            ${JSON.stringify(audience)}::jsonb, ${input.waitingRoom ?? false}, ${input.now ? sql`now()` : null})
          returning *`)
      ).rows;
      if (!m) throw new AppError('INTERNAL_ERROR');
      await tx.execute(sql`
        insert into meeting_invites (institution_id, campus_id, meeting_id, user_id)
        select ${a.institutionId}, ${campusId}, ${m.id}, u from unnest(array[${inList(invited)}]::uuid[]) as u`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'meeting.created',
        entityType: 'meeting',
        entityId: m.id,
      });
      await this.notify(tx, m, invited, input.now ? 'started' : 'invited');
      if (!input.now) this.arm(m);
      return { id: m.id, joinCode: code, invited: invited.length };
    });
  }

  private async notify(
    tx: Tx,
    m: MeetingRow,
    to: string[],
    what: 'invited' | 'started' | 'reminder' | 'cancelled',
  ) {
    const [x] = (
      await tx.execute<{ host: string; tz: string | null }>(sql`
        select u.display_name as host, (select timezone from institution_settings where institution_id = ${m.institution_id}) as tz
        from users u where u.id = ${m.host_user_id}`)
    ).rows;
    const when = new Intl.DateTimeFormat('en-GB', {
      timeZone: x?.tz ?? 'Asia/Karachi',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(m.starts_at));
    const title = {
      invited: `Meeting invitation: ${m.title}`,
      started: `Meeting started: ${m.title}`,
      reminder: `Meeting soon: ${m.title}`,
      cancelled: `Meeting cancelled: ${m.title}`,
    }[what];
    const body = {
      invited: `${x?.host ?? 'Your teacher'} invited you to a live class on ${when}. Open it to join.`,
      started: `${x?.host ?? 'Your teacher'} has started the class. Join now.`,
      reminder: `${x?.host ?? 'Your teacher'}'s class starts at ${when}.`,
      cancelled: `${x?.host ?? 'Your teacher'} cancelled the class planned for ${when}.`,
    }[what];
    await notifyUsers(tx, m.institution_id, to, {
      kind: 'meeting',
      title: title.slice(0, 200),
      body,
      link: what === 'cancelled' ? '/meetings' : `/meet/${m.join_code}`,
      campusId: m.campus_id,
    });
  }

  private async invitees(tx: Tx, meetingId: string): Promise<string[]> {
    return (
      await tx.execute<{ u: string }>(
        sql`select user_id as u from meeting_invites where meeting_id = ${meetingId} and banned_at is null`,
      )
    ).rows.map((r) => r.u);
  }

  /**
   * Reminder 10 minutes before a scheduled meeting. The API has no cross-school job runner (and the
   * server is off at night), so the timer is armed when the meeting is made and again whenever
   * someone lists meetings; reminded_at makes sure it is sent once.
   */
  // ponytail: in-process timers, lost on restart until the next list. A job table + runner if
  // reminders must never be missed.
  private arm(m: MeetingRow) {
    if (m.status !== 'scheduled' || m.reminded_at || this.reminders.has(m.id)) return;
    const due = new Date(m.starts_at).getTime() - REMIND_BEFORE_MS - Date.now();
    if (due > ARM_WITHIN_MS || due < -REMIND_BEFORE_MS) return;
    const host: Actor = {
      institutionId: m.institution_id,
      userId: m.host_user_id,
      campus: { campusId: m.campus_id },
    };
    const t = setTimeout(
      () => {
        this.reminders.delete(m.id);
        void this.tenant(host, async (tx) => {
          const [row] = (
            await tx.execute<MeetingRow>(sql`
              update meetings set reminded_at = now()
              where id = ${m.id} and status = 'scheduled' and reminded_at is null returning *`)
          ).rows;
          if (row) await this.notify(tx, row, await this.invitees(tx, row.id), 'reminder');
        }).catch(() => undefined);
      },
      Math.max(0, due),
    );
    t.unref();
    this.reminders.set(m.id, t);
  }

  list(a: Actor, w: Who) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<
          MeetingRow & {
            host: string;
            invited: number;
            attended: number;
            my_seconds: number | null;
            recordings: number;
          }
        >(sql`
          select m.*, u.display_name as host,
            (select count(*)::int from meeting_invites i where i.meeting_id = m.id) as invited,
            (select count(*)::int from meeting_attendance t join meeting_invites i
               on i.meeting_id = t.meeting_id and i.user_id = t.user_id where t.meeting_id = m.id) as attended,
            (select seconds from meeting_attendance t where t.meeting_id = m.id and t.user_id = ${a.userId}) as my_seconds,
            (select count(*)::int from meeting_recordings r
               where r.meeting_id = m.id and r.status = 'ready' and r.expires_at > now()) as recordings
          from meetings m join users u on u.id = m.host_user_id
          where ${
            w.student
              ? sql`exists (select 1 from meeting_invites i where i.meeting_id = m.id and i.user_id = ${a.userId} and i.banned_at is null)`
              : w.all
                ? sql`true`
                : sql`m.host_user_id = ${a.userId}`
          }
          order by m.starts_at desc limit 300`)
      ).rows;
      for (const m of rows) this.arm(m);
      return rows.map((m) => ({
        id: m.id,
        title: m.title,
        description: m.description,
        startsAt: new Date(m.starts_at).toISOString(),
        durationMin: m.duration_min,
        status: m.status,
        joinCode: m.join_code,
        host: m.host,
        mine: m.host_user_id === a.userId,
        recordings: m.recordings,
        ...(w.student
          ? { mySeconds: m.my_seconds ?? 0 }
          : { invited: m.invited, attended: m.attended }),
      }));
    });
  }

  private async meeting(tx: Tx, id: string): Promise<MeetingRow> {
    const [m] = (await tx.execute<MeetingRow>(sql`select * from meetings where id = ${id}`)).rows;
    if (!m) throw new AppError('RESOURCE_NOT_FOUND');
    return m;
  }

  private async hostMeeting(tx: Tx, a: Actor, id: string): Promise<MeetingRow> {
    const m = await this.meeting(tx, id);
    if (m.host_user_id !== a.userId) throw new AppError('RESOURCE_NOT_FOUND');
    return m;
  }

  /** History: attendance, bans and chat. The host, or staff with academics:manage. */
  detail(a: Actor, w: Who, id: string) {
    return this.tenant(a, async (tx) => {
      const m = await this.meeting(tx, id);
      if (w.student || (m.host_user_id !== a.userId && !w.all))
        throw new AppError('RESOURCE_NOT_FOUND');
      const people = (
        await tx.execute<{
          user_id: string;
          name: string;
          invited: boolean;
          banned: boolean;
          first_joined_at: string | null;
          last_left_at: string | null;
          seconds: number | null;
          joins: number | null;
          removed: boolean | null;
        }>(sql`
          select coalesce(i.user_id, t.user_id) as user_id, u.display_name as name, i.user_id is not null as invited,
            i.banned_at is not null as banned, t.first_joined_at, t.last_left_at, t.seconds, t.joins, t.removed
          from (select * from meeting_invites where meeting_id = ${id}) i
          full join (select * from meeting_attendance where meeting_id = ${id}) t on t.user_id = i.user_id
          join users u on u.id = coalesce(i.user_id, t.user_id)
          order by u.display_name`)
      ).rows;
      const messages = await this.messages(tx, id);
      const [host] = (
        await tx.execute<{ name: string }>(
          sql`select display_name as name from users where id = ${m.host_user_id}`,
        )
      ).rows;
      return {
        id: m.id,
        title: m.title,
        description: m.description,
        startsAt: new Date(m.starts_at).toISOString(),
        durationMin: m.duration_min,
        status: m.status,
        joinCode: m.join_code,
        host: host?.name ?? '',
        mine: m.host_user_id === a.userId,
        audience: m.audience,
        attendance: people
          .filter((p) => p.user_id !== m.host_user_id)
          .map((p) => ({
            userId: p.user_id,
            name: p.name,
            invited: p.invited,
            banned: p.banned,
            attended: p.first_joined_at !== null,
            firstJoinedAt: p.first_joined_at && new Date(p.first_joined_at).toISOString(),
            lastLeftAt: p.last_left_at && new Date(p.last_left_at).toISOString(),
            seconds: p.seconds ?? 0,
            joins: p.joins ?? 0,
            removed: p.removed ?? false,
          })),
        messages,
      };
    });
  }

  private async messages(tx: Tx, id: string) {
    return (
      await tx.execute<{ id: string; user_id: string; name: string; body: string; at: string }>(sql`
        select x.id, x.sender_user_id as user_id, u.display_name as name, x.body, x.created_at as at
        from (select * from meeting_messages where meeting_id = ${id} order by created_at desc limit 300) x
        join users u on u.id = x.sender_user_id order by x.created_at`)
    ).rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      name: r.name,
      body: r.body,
      at: new Date(r.at).toISOString(),
    }));
  }

  start(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const m = await this.hostMeeting(tx, a, id);
      if (m.status === 'live') return { ok: true };
      if (m.status !== 'scheduled') throw new AppError('MEETING_NOT_LIVE');
      await tx.execute(
        sql`update meetings set status = 'live', started_at = now() where id = ${id}`,
      );
      await this.notify(tx, m, await this.invitees(tx, id), 'started');
      clearTimeout(this.reminders.get(id));
      this.reminders.delete(id);
      return { ok: true };
    });
  }

  cancel(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const m = await this.hostMeeting(tx, a, id);
      if (m.status !== 'scheduled') throw new AppError('MEETING_NOT_LIVE');
      await tx.execute(sql`update meetings set status = 'cancelled' where id = ${id}`);
      await this.notify(tx, m, await this.invitees(tx, id), 'cancelled');
      clearTimeout(this.reminders.get(id));
      this.reminders.delete(id);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'meeting.cancelled',
        entityType: 'meeting',
        entityId: id,
      });
    });
  }

  /**
   * Opening a meeting link: finds the meeting by its code inside the signed-in person's school and
   * says whether they may join. Not invited (or another school's code) is "not found"; a ban is said.
   */
  join(a: Actor, code: string) {
    return this.tenant(a, async (tx) => {
      const [m] = (
        await tx.execute<MeetingRow & { host: string }>(sql`
          select m.*, u.display_name as host from meetings m join users u on u.id = m.host_user_id
          where m.join_code = ${code}`)
      ).rows;
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      const host = m.host_user_id === a.userId;
      if (!host) await this.assertInvited(tx, m.id, a.userId);
      return {
        id: m.id,
        title: m.title,
        description: m.description,
        host: m.host,
        startsAt: new Date(m.starts_at).toISOString(),
        durationMin: m.duration_min,
        status: m.status,
        startedAt: m.started_at && new Date(m.started_at).toISOString(),
        role: host ? ('host' as const) : ('student' as const),
        video: this.sfu.enabled,
      };
    });
  }

  async assertInvited(tx: Tx, meetingId: string, userId: string) {
    const [i] = (
      await tx.execute<{ banned: boolean }>(sql`
        select banned_at is not null as banned from meeting_invites where meeting_id = ${meetingId} and user_id = ${userId}`)
    ).rows;
    if (!i) throw new AppError('RESOURCE_NOT_FOUND');
    if (i.banned) throw new AppError('MEETING_BANNED');
  }

  // ── The live room ────────────────────────────────────────────────────────

  private async ensureRoom(tx: Tx, m: MeetingRow): Promise<Room> {
    let room = this.rooms.all.get(m.id);
    if (!room) {
      // A recording that was running before a server restart is still running in the host's browser.
      const [rec] = (
        await tx.execute<{ id: string; started_at: string }>(sql`
          select id, started_at from meeting_recordings
          where meeting_id = ${m.id} and status = 'recording' order by started_at desc limit 1`)
      ).rows;
      room = {
        id: m.id,
        institutionId: m.institution_id,
        campusId: m.campus_id,
        hostId: m.host_user_id,
        title: m.title,
        settings: {
          locked: m.locked,
          waitingRoom: m.waiting_room,
          chatOpen: m.chat_open,
          boardOpen: m.board_open,
          boardEdit: m.board_edit,
        },
        people: new Map(),
        requests: new Set(),
        shareAllowed: null,
        banned: new Map(
          (
            await tx.execute<{ user_id: string; name: string }>(sql`
              select i.user_id, u.display_name as name from meeting_invites i join users u on u.id = i.user_id
              where i.meeting_id = ${m.id} and i.banned_at is not null`)
          ).rows.map((r) => [r.user_id, r.name]),
        ),
        chain: Promise.resolve(),
        trackCounter: 0,
        recording: rec ? { id: rec.id, startedAt: new Date(rec.started_at).getTime() } : null,
      };
      this.rooms.all.set(m.id, room);
    }
    return room;
  }

  /**
   * A browser opens the room's event stream. Re-checks everything (session, invite, ban, lock) on
   * every connection, so a refresh or a shared link never skips a check. Returns the close handler.
   */
  async open(a: Actor, id: string, send: Send, end: () => void): Promise<() => void> {
    const { room, name, host } = await this.tenant(a, async (tx) => {
      const m = await this.meeting(tx, id);
      const host = m.host_user_id === a.userId;
      if (!host) await this.assertInvited(tx, id, a.userId);
      if (m.status !== 'live') throw new AppError('MEETING_NOT_LIVE');
      const [u] = (
        await tx.execute<{ name: string }>(
          sql`select display_name as name from users where id = ${a.userId}`,
        )
      ).rows;
      return { room: await this.ensureRoom(tx, m), name: u?.name ?? '', host };
    });
    let p = room.people.get(a.userId);
    let arrived = false;
    if (!p) {
      if (!host && room.settings.locked) throw new AppError('MEETING_LOCKED');
      p = {
        userId: a.userId,
        name,
        host,
        actor: a,
        streams: new Map(),
        admitted: host || !room.settings.waitingRoom,
        tracks: {},
      };
      room.people.set(a.userId, p);
      arrived = p.admitted;
    }
    clearTimeout(p.leaving);
    p.leaving = undefined;
    const key = Symbol();
    p.streams.set(key, { send, end });
    if (arrived) await this.arrive(room, p);
    this.rooms.changed(room);
    return () => this.streamClosed(room, a.userId, key);
  }

  private streamClosed(room: Room, userId: string, key: symbol) {
    const p = room.people.get(userId);
    if (!p?.streams.delete(key) || p.streams.size) return;
    clearTimeout(p.leaving);
    p.leaving = setTimeout(() => void this.depart(room, userId), this.graceMs);
    p.leaving.unref();
  }

  private async arrive(room: Room, p: Person) {
    await this.tenant(p.actor, (tx) =>
      tx.execute(sql`
        insert into meeting_attendance (institution_id, campus_id, meeting_id, user_id, first_joined_at, last_joined_at)
        values (${room.institutionId}, ${room.campusId}, ${room.id}, ${p.userId}, now(), now())
        on conflict (meeting_id, user_id) do update set last_joined_at = now(), last_left_at = null,
          joins = meeting_attendance.joins + 1`),
    ).catch(() => undefined);
    if (!p.host) this.rooms.send(room, room.hostId, { type: 'joined', name: p.name });
  }

  /** Closes the attendance visit: adds the time since the last join. */
  private async leaveRecord(room: Room, p: Person, removed = false) {
    await this.tenant(p.actor, (tx) =>
      tx.execute(sql`
        update meeting_attendance set last_left_at = now(), removed = removed or ${removed},
          seconds = seconds + greatest(0, extract(epoch from now() - last_joined_at))::int
        where meeting_id = ${room.id} and user_id = ${p.userId} and last_left_at is null`),
    ).catch(() => undefined);
  }

  /** The person's video session is cut at the media server (whatever their browser does). */
  private async cutMedia(p: Person, kinds?: Kind[]) {
    if (!p.rtc) return;
    const mids = [...p.rtc.pushed].filter(([, k]) => !kinds || kinds.includes(k)).map(([m]) => m);
    if (!kinds) mids.push(...p.rtc.pulled);
    for (const m of mids) p.rtc.pushed.delete(m);
    if (!kinds) p.rtc.pulled.clear();
    for (const k of kinds ?? (Object.keys(p.tracks) as Kind[])) delete p.tracks[k];
    await this.sfu.close(p.rtc.sessionId, mids);
  }

  private async depart(room: Room, userId: string, removed = false) {
    const p = room.people.get(userId);
    if (!p || (!removed && p.streams.size)) return;
    clearTimeout(p.leaving);
    room.people.delete(userId);
    room.requests.delete(userId);
    if (room.shareAllowed === userId) room.shareAllowed = null;
    await this.cutMedia(p);
    if (p.admitted) {
      await this.leaveRecord(room, p, removed);
      if (!p.host) this.rooms.send(room, room.hostId, { type: 'left', name: p.name });
    }
    this.rooms.changed(room);
  }

  /** The person must be in the room (let in, with a stream open or reconnecting). */
  present(id: string, userId: string): { room: Room; p: Person } {
    const room = this.rooms.all.get(id);
    const p = room?.people.get(userId);
    if (!room || !p?.admitted) throw new AppError('MEETING_NOT_IN_ROOM');
    return { room, p };
  }

  async hostAction(a: Actor, id: string, act: HostAction) {
    const { room, p } = this.present(id, a.userId);
    if (!p.host) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const target = 'userId' in act ? room.people.get(act.userId) : undefined;
    switch (act.action) {
      case 'admit':
        if (target && !target.admitted) {
          target.admitted = true;
          await this.arrive(room, target);
        }
        break;
      case 'reject':
        if (target && !target.admitted) {
          this.rooms.endStreams(room, act.userId, { type: 'rejected' });
          room.people.delete(act.userId);
        }
        break;
      case 'mute':
        if (target && !target.host) await this.mute(room, target);
        break;
      case 'mute_all':
        for (const t of room.people.values()) if (!t.host) await this.mute(room, t);
        break;
      case 'remove':
      case 'ban': {
        const banned = act.action === 'ban';
        if (act.userId === room.hostId) throw new AppError('VALIDATION_FAILED');
        if (banned) {
          const name = await this.tenant(a, async (tx) => {
            const r = await tx.execute<{ name: string }>(sql`
              update meeting_invites i set banned_at = now(), banned_by = ${a.userId}
              from users u where u.id = i.user_id and i.meeting_id = ${id} and i.user_id = ${act.userId}
              returning u.display_name as name`);
            if (!r.rows[0]) throw new AppError('RESOURCE_NOT_FOUND');
            await recordAudit(tx, {
              institutionId: a.institutionId,
              actorUserId: a.userId,
              action: 'meeting.banned',
              entityType: 'meeting',
              entityId: id,
              meta: { userId: act.userId },
            });
            return r.rows[0].name;
          });
          room.banned.set(act.userId, name);
        }
        if (target) {
          this.rooms.endStreams(room, act.userId, { type: 'removed', banned });
          await this.depart(room, act.userId, true);
        }
        break;
      }
      case 'unban':
        await this.tenant(a, (tx) =>
          tx.execute(sql`
            update meeting_invites set banned_at = null, banned_by = null
            where meeting_id = ${id} and user_id = ${act.userId}`),
        );
        room.banned.delete(act.userId);
        break;
      case 'share_allow':
        if (target?.admitted) {
          room.requests.delete(act.userId);
          room.shareAllowed = act.userId;
          this.rooms.send(room, act.userId, { type: 'share-allowed' });
        }
        break;
      case 'share_deny':
        room.requests.delete(act.userId);
        if (room.shareAllowed === act.userId) room.shareAllowed = null;
        this.rooms.send(room, act.userId, { type: 'share-denied' });
        break;
      case 'share_stop':
        await this.stopShare(room);
        break;
      case 'end':
        await this.end(a, room);
        return { ok: true };
      default: {
        const [key, column] = SETTING_COLUMN[act.action];
        await this.tenant(a, (tx) =>
          tx.execute(sql`update meetings set ${sql.raw(column)} = ${act.on} where id = ${id}`),
        );
        room.settings[key as keyof Settings] = act.on;
        if (act.action === 'waiting_room' && !act.on)
          for (const t of room.people.values())
            if (!t.admitted) {
              t.admitted = true;
              await this.arrive(room, t);
            }
      }
    }
    this.rooms.changed(room);
    return { ok: true };
  }

  private async mute(room: Room, t: Person) {
    if (!t.tracks.audio) return;
    await this.cutMedia(t, ['audio']);
    this.rooms.send(room, t.userId, { type: 'muted' });
  }

  private async stopShare(room: Room) {
    for (const t of room.people.values())
      if (t.tracks.screen) {
        await this.cutMedia(t, ['screen']);
        this.rooms.send(room, t.userId, { type: 'share-stopped' });
      }
    room.shareAllowed = null;
  }

  private async end(a: Actor, room: Room) {
    for (const p of [...room.people.values()]) {
      await this.cutMedia(p);
      if (p.admitted) await this.leaveRecord(room, p);
      clearTimeout(p.leaving);
      this.rooms.endStreams(room, p.userId, { type: 'ended' });
    }
    room.people.clear();
    await room.chain.catch(() => undefined);
    await this.tenant(a, async (tx) => {
      await tx.execute(
        sql`update meetings set status = 'ended', ended_at = now() where id = ${room.id}`,
      );
      // Finished recordings are kept 72 hours from the end of the meeting (spec 2026-12-09 §4).
      await tx.execute(sql`
        update meeting_recordings set expires_at = now() + interval '72 hours'
        where meeting_id = ${room.id} and status = 'ready'`);
      if (room.board) await this.compact(tx, room);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'meeting.ended',
        entityType: 'meeting',
        entityId: room.id,
      });
    });
    this.rooms.all.delete(room.id);
  }

  /** A student asks (or stops asking) to share their screen; the host is told at once. */
  shareRequest(a: Actor, id: string, on: boolean) {
    const { room, p } = this.present(id, a.userId);
    if (p.host) return { ok: true };
    if (on) {
      room.requests.add(a.userId);
      this.rooms.send(room, room.hostId, { type: 'share-request', name: p.name });
    } else room.requests.delete(a.userId);
    this.rooms.changed(room);
    return { ok: true };
  }

  // ── Chat ────────────────────────────────────────────────────────────────

  async chat(a: Actor, id: string, body: string) {
    const { room, p } = this.present(id, a.userId);
    if (!p.host && !room.settings.chatOpen) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const [m] = await this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{ id: string; at: string }>(sql`
          insert into meeting_messages (institution_id, campus_id, meeting_id, sender_user_id, body)
          values (${room.institutionId}, ${room.campusId}, ${id}, ${a.userId}, ${body}) returning id, created_at as at`)
        ).rows,
    );
    if (!m) throw new AppError('INTERNAL_ERROR');
    const msg = {
      id: m.id,
      userId: a.userId,
      name: p.name,
      body,
      at: new Date(m.at).toISOString(),
    };
    this.rooms.broadcast(room, { type: 'chat', m: msg });
    return msg;
  }

  chatHistory(a: Actor, id: string) {
    this.present(id, a.userId);
    return this.tenant(a, (tx) => this.messages(tx, id));
  }

  // ── Whiteboard ──────────────────────────────────────────────────────────

  private async loadBoard(tx: Tx, id: string) {
    const [m] = (
      await tx.execute<{ board: Board; board_seq: number }>(
        sql`select board, board_seq from meetings where id = ${id}`,
      )
    ).rows;
    if (!m) throw new AppError('RESOURCE_NOT_FOUND');
    const objects: Board = { ...m.board };
    const ops = (
      await tx.execute<{ seq: number; op: BoardOp }>(sql`
        select seq, op from meeting_board_ops where meeting_id = ${id} and seq > ${m.board_seq} order by seq`)
    ).rows;
    for (const o of ops) applyOp(objects, o.op);
    return { objects, seq: Number(ops.at(-1)?.seq ?? m.board_seq), sinceSnapshot: ops.length };
  }

  private async ensureBoard(a: Actor, room: Room) {
    if (!room.board) room.board = await this.tenant(a, (tx) => this.loadBoard(tx, room.id));
    return room.board;
  }

  /** The board now: live from the room, or saved (meeting history) for the host and administrators. */
  async board(a: Actor, w: Who, id: string) {
    const room = this.rooms.all.get(id);
    const p = room?.people.get(a.userId);
    if (room && p?.admitted) {
      if (!p.host && !room.settings.boardOpen) throw new AppError('AUTHZ_PERMISSION_DENIED');
      const b = await this.ensureBoard(a, room);
      return { seq: b.seq, objects: b.objects };
    }
    return this.tenant(a, async (tx) => {
      const m = await this.meeting(tx, id);
      if (w.student || (m.host_user_id !== a.userId && !w.all))
        throw new AppError('MEETING_NOT_IN_ROOM');
      const b = await this.loadBoard(tx, id);
      return { seq: b.seq, objects: b.objects };
    });
  }

  /**
   * Whiteboard changes, applied one meeting at a time in arrival order. Each op is checked against
   * the board as it stands (host: anything; students: only with collaborative mode, only their own
   * objects). Returns how many were refused so the page can reload the board.
   */
  boardOps(a: Actor, id: string, ops: BoardOp[]) {
    const { room, p } = this.present(id, a.userId);
    const run = room.chain.then(async () => {
      const board = await this.ensureBoard(a, room);
      const who = {
        userId: a.userId,
        host: p.host,
        canDraw: room.settings.boardOpen && room.settings.boardEdit,
      };
      const accepted: { seq: number; op: BoardOp }[] = [];
      let refused = 0;
      for (const raw of ops) {
        if (!allowed(board.objects, raw, who)) {
          refused++;
          continue;
        }
        const op = stamp(board.objects, raw, a.userId);
        applyOp(board.objects, op);
        accepted.push({ seq: ++board.seq, op });
      }
      if (!accepted.length) return { seq: board.seq, refused };
      try {
        await this.tenant(a, async (tx) => {
          await tx.execute(sql`
            insert into meeting_board_ops (institution_id, campus_id, meeting_id, seq, author_user_id, op)
            select ${room.institutionId}, ${room.campusId}, ${id}, (x->>'seq')::bigint, ${a.userId}, x->'op'
            from jsonb_array_elements(${JSON.stringify(accepted)}::jsonb) as x`);
          board.sinceSnapshot += accepted.length;
          if (board.sinceSnapshot >= COMPACT_AFTER) await this.compact(tx, room);
        });
      } catch (e) {
        room.board = undefined; // memory ran ahead of the database: reload on next use
        throw e;
      }
      this.rooms.broadcast(
        room,
        { type: 'ops', by: a.userId, ops: accepted },
        (x) => x.admitted && (x.host || room.settings.boardOpen),
      );
      return { seq: board.seq, refused };
    });
    room.chain = run.catch(() => undefined);
    return run;
  }

  /** Folds the op log into the meeting's board snapshot, so a late joiner loads one document. */
  private async compact(tx: Tx, room: Room) {
    const b = room.board;
    if (!b) return;
    await tx.execute(
      sql`update meetings set board = ${JSON.stringify(b.objects)}::jsonb, board_seq = ${b.seq} where id = ${room.id}`,
    );
    await tx.execute(
      sql`delete from meeting_board_ops where meeting_id = ${room.id} and seq <= ${b.seq}`,
    );
    b.sinceSnapshot = 0;
  }

  // ── Video (Cloudflare Realtime) ─────────────────────────────────────────

  /** A fresh media session for this browser; any older one of the same person is cut. */
  async rtcSession(a: Actor, id: string) {
    const { room, p } = this.present(id, a.userId);
    if (!this.sfu.enabled) throw new AppError('MEETING_VIDEO_NOT_CONFIGURED');
    await this.cutMedia(p);
    const sessionId = await this.sfu.newSession();
    p.rtc = { sessionId, pushed: new Map(), pulled: new Set() };
    this.rooms.changed(room);
    return { iceServers: await this.sfu.iceServers() };
  }

  private rtcOf(id: string, userId: string) {
    const { room, p } = this.present(id, userId);
    if (!p.rtc) throw new AppError('MEETING_NOT_IN_ROOM');
    return { room, p, rtc: p.rtc };
  }

  /** Sends my microphone, camera or screen. Screen: the host any time; a student only once allowed. */
  async rtcPush(a: Actor, id: string, offer: Sdp, tracks: { mid: string; kind: Kind }[]) {
    const { room, p, rtc } = this.rtcOf(id, a.userId);
    const kinds = new Set(tracks.map((t) => t.kind));
    if (kinds.size !== tracks.length) throw new AppError('VALIDATION_FAILED');
    if (kinds.has('screen')) {
      if (!p.host && room.shareAllowed !== a.userId) throw new AppError('AUTHZ_PERMISSION_DENIED');
      const other = [...room.people.values()].find((x) => x.tracks.screen && x !== p);
      if (other) {
        if (!p.host) throw new AppError('MEETING_SCREEN_BUSY');
        await this.cutMedia(other, ['screen']); // only one screen at a time: the host takes over
        this.rooms.send(room, other.userId, { type: 'share-stopped' });
      }
    }
    // A kind sent again (camera switched back on) replaces the old track.
    await this.cutMedia(p, [...kinds]);
    const named = tracks.map((t) => ({ ...t, trackName: `${t.kind}-${++room.trackCounter}` }));
    const answer = await this.sfu.push(
      rtc.sessionId,
      offer,
      named.map((t) => ({ mid: t.mid, trackName: t.trackName })),
    );
    for (const t of named) {
      rtc.pushed.set(t.mid, t.kind);
      p.tracks[t.kind] = t.trackName;
    }
    this.rooms.changed(room);
    return { answer };
  }

  /** Receives other people's published tracks. Only people in the room, only what they send now. */
  async rtcPull(a: Actor, id: string, want: { userId: string; kind: Kind }[]) {
    const { room, rtc } = this.rtcOf(id, a.userId);
    const list = want.flatMap((w) => {
      const pub = room.people.get(w.userId);
      const trackName = pub?.tracks[w.kind];
      if (w.userId === a.userId || !pub?.admitted || !pub.rtc || !trackName) return [];
      return [{ userId: w.userId, kind: w.kind, sessionId: pub.rtc.sessionId, trackName }];
    });
    if (!list.length) return { offer: null, tracks: [] };
    const r = await this.sfu.pull(
      rtc.sessionId,
      list.map((t) => ({ sessionId: t.sessionId, trackName: t.trackName })),
    );
    const tracks = list.flatMap((t) => {
      const got = r.tracks.find((x) => x.trackName === t.trackName && x.mid);
      if (!got?.mid) return [];
      rtc.pulled.add(got.mid);
      return [{ userId: t.userId, kind: t.kind, trackName: t.trackName, mid: got.mid }];
    });
    return { offer: r.offer, tracks };
  }

  async rtcRenegotiate(a: Actor, id: string, answer: Sdp) {
    const { rtc } = this.rtcOf(id, a.userId);
    await this.sfu.renegotiate(rtc.sessionId, answer);
    return { ok: true };
  }

  /** Stops my own tracks (camera off, stop sharing, or no longer watching someone). */
  async rtcClose(a: Actor, id: string, mids: string[]) {
    const { room, p, rtc } = this.rtcOf(id, a.userId);
    const mine = mids.filter((m) => rtc.pushed.has(m) || rtc.pulled.has(m));
    for (const m of mine) {
      const kind = rtc.pushed.get(m);
      rtc.pushed.delete(m);
      rtc.pulled.delete(m);
      if (kind) delete p.tracks[kind];
      if (kind === 'screen' && room.shareAllowed === a.userId) room.shareAllowed = null;
    }
    await this.sfu.close(rtc.sessionId, mine);
    this.rooms.changed(room);
    return { ok: true };
  }
}
