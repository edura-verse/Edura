import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { FILE_STORE, type FileStore } from '../../../platform/storage/storage.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { CHAT_LIMITS, fileLabel, sniffChat, VOICE_MAX_S } from './attachments.js';
import { MessageEvents } from './live.js';

/** Who a message to many goes to (QA round 2, issue 27). Always narrowed to who I may write to. */
export type Audience = { campusId?: string } & (
  | { kind: 'role'; roleId: string }
  | { kind: 'staff' | 'guardians' | 'students' }
  | { kind: 'class' | 'class_guardians'; classId: string }
  | { kind: 'year' | 'year_guardians'; year: string }
  | { kind: 'group'; groupId: string }
);

/** What someone who only teaches may send to; the rest is for those who manage a campus. */
const TEACHER_AUDIENCES = new Set<Audience['kind']>(['class', 'class_guardians', 'group']);
const GROUP_MAX = 1000;

/** Campuses a role applies to: every campus, some, or none. */
type Scope = 'all' | string[];

/** What a person is, as far as messaging cares (spec 2026-11-25-inbox-messaging-design.md §2). */
interface Me {
  id: string;
  any: boolean;
  superAdmin: boolean;
  /** Campuses where they hold people:manage. */
  admin: Scope | null;
  /** Campuses of their staff (non-student, non-guardian) roles. */
  staff: Scope | null;
  student: boolean;
  guardian: boolean;
}

export interface ReviewFilter {
  person?: string;
  roleId?: string;
  campusId?: string;
  from?: string;
  to?: string;
  q?: string;
}

/** A file on a message, as the chat screens show it. */
export interface ChatFile {
  id: string;
  kind: string;
  name: string;
  size: number;
  duration: number | null;
}
type FileRow = {
  file_id: string | null;
  file_kind: string | null;
  file_name: string | null;
  file_size: number | null;
  file_duration: number | null;
};
/** Selects a message's file columns; needs `left join dm_files f on f.id = m.file_id`. */
const FILE_COLS = sql.raw(
  'f.id as file_id, f.kind as file_kind, f.original_name as file_name, f.size_bytes as file_size, f.duration_s as file_duration',
);
const fileOf = (r: FileRow): ChatFile | undefined =>
  r.file_id && r.file_kind
    ? {
        id: r.file_id,
        kind: r.file_kind,
        name: r.file_name ?? 'file',
        size: r.file_size ?? 0,
        duration: r.file_duration,
      }
    : undefined;
/** What a message says in the chat list and notifications: its text, else what it carries. */
const gist = (body: string, f?: { kind: string; name: string; duration: number | null }) =>
  body.trim() || (f ? fileLabel(f) : '');

const snippet = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}...` : s);
const like = (q: string) => `%${q.replace(/[%_\\]/g, '\\$&')}%`;
const widen = (s: Scope | null, campus: string | null): Scope =>
  campus === null || s === 'all' ? 'all' : [...(s ?? []), campus];
const inScope = (col: SQL, s: Scope) => (s === 'all' ? sql`true` : sql`${col} in (${inList(s)})`);

/** `x` has a staff role, is a student, or is a guardian of a student, in one of these campuses. */
const inCampuses = (x: SQL, s: Scope) => sql`(
  exists (select 1 from memberships m2 join membership_roles mr2 on mr2.membership_id = m2.id
    join roles r2 on r2.id = mr2.role_id and r2.institution_id = mr2.institution_id
    where m2.user_id = ${x} and m2.status = 'active' and r2.key not in ('student', 'guardian')
      and (mr2.campus_id is null or ${inScope(sql`mr2.campus_id`, s)}))
  or exists (select 1 from students s2 where s2.user_id = ${x} and ${inScope(sql`s2.campus_id`, s)})
  or exists (select 1 from guardian_links g2 join students s3 on s3.user_id = g2.student_user_id
    where g2.guardian_user_id = ${x} and ${inScope(sql`s3.campus_id`, s)}))`;

/** `x` holds a permission, optionally through a role that applies in one of these campuses. */
const holds = (x: SQL, permission: string, s?: Scope) => sql`exists (
  select 1 from memberships m2 join membership_roles mr2 on mr2.membership_id = m2.id
  join role_permissions rp on rp.role_id = mr2.role_id and rp.institution_id = mr2.institution_id
  where m2.user_id = ${x} and m2.status = 'active' and rp.permission_key = ${permission}
  ${s ? sql`and (mr2.campus_id is null or ${inScope(sql`mr2.campus_id`, s)})` : sql``})`;

const teaches = (teacher: SQL, student: SQL) => sql`exists (select 1 from enrollments e
  join courses c on c.id = e.course_id where e.student_user_id = ${student} and c.teacher_user_id = ${teacher})`;
const teachesChildOf = (teacher: SQL, guardian: SQL) => sql`exists (select 1 from guardian_links gl
  join enrollments e on e.student_user_id = gl.student_user_id join courses c on c.id = e.course_id
  where gl.guardian_user_id = ${guardian} and c.teacher_user_id = ${teacher})`;

/**
 * May `me` START a conversation with `x`? The one rule behind the check, the "New message" list and
 * messages to a role, so the three can never disagree (spec §3).
 */
function startable(me: Me, x: SQL): SQL {
  if (me.superAdmin) return sql`true`;
  const id = sql`${me.id}::uuid`;
  const parts: SQL[] = [];
  if (me.admin) parts.push(holds(x, 'settings:manage'), inCampuses(x, me.admin));
  if (me.staff)
    parts.push(holds(x, 'people:manage', me.staff), teaches(id, x), teachesChildOf(id, x));
  if (me.student) parts.push(teaches(x, id));
  if (me.guardian) parts.push(teachesChildOf(x, id));
  return parts.length ? sql`(${sql.join(parts, sql` or `)})` : sql`false`;
}

/**
 * One-to-one messages. Who may write to whom is decided here on the server; the database separately
 * keeps every conversation visible only to its two participants (and, in review mode, the super
 * admin) and refuses any change to a sent message.
 */
@Injectable()
export class MessagesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(MessageEvents) private readonly live: MessageEvents,
    @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  private async profile(tx: Tx, id: string): Promise<Me> {
    const rows = (
      await tx.execute<{ key: string; campus_id: string | null; sa: boolean; adm: boolean }>(sql`
        select r.key, mr.campus_id,
          exists (select 1 from role_permissions rp where rp.role_id = r.id and rp.institution_id = r.institution_id and rp.permission_key = 'settings:manage') as sa,
          exists (select 1 from role_permissions rp where rp.role_id = r.id and rp.institution_id = r.institution_id and rp.permission_key = 'people:manage') as adm
        from memberships m join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where m.user_id = ${id} and m.status = 'active'`)
    ).rows;
    const me: Me = {
      id,
      any: rows.length > 0,
      superAdmin: false,
      admin: null,
      staff: null,
      student: false,
      guardian: false,
    };
    for (const r of rows) {
      if (r.sa) me.superAdmin = true;
      if (r.adm) me.admin = widen(me.admin, r.campus_id);
      if (r.key === 'student') me.student = true;
      else if (r.key === 'guardian') me.guardian = true;
      else me.staff = widen(me.staff, r.campus_id);
    }
    return me;
  }

  private async may(tx: Tx, me: Me, to: string): Promise<boolean> {
    if (!me.any || me.id === to) return false;
    const [r] = (
      await tx.execute<{ ok: boolean }>(sql`
        select (exists (select 1 from memberships where user_id = ${to} and status = 'active')
          and ${startable(me, sql`${to}::uuid`)}) as ok`)
    ).rows;
    return Boolean(r?.ok);
  }

  /** Writing in an existing conversation: either of the two may start it with the other. */
  private async canReply(tx: Tx, me: string, other: string) {
    return (
      (await this.may(tx, await this.profile(tx, me), other)) ||
      (await this.may(tx, await this.profile(tx, other), me))
    );
  }

  /**
   * The campus each recipient's notification belongs to. Inside a campus the database only accepts
   * that campus; at organization level it is the recipient's own (student, child, staff role), else
   * the first campus.
   */
  private async campusesFor(tx: Tx, a: Actor, ids: string[]) {
    const out = new Map<string, string[]>();
    if ('campusId' in a.campus) {
      out.set(a.campus.campusId, ids);
      return out;
    }
    const rows = (
      await tx.execute<{ id: string; campus: string }>(sql`
        select u as id, coalesce(
          (select campus_id from students where user_id = u),
          (select s.campus_id from guardian_links g join students s on s.user_id = g.student_user_id where g.guardian_user_id = u limit 1),
          (select mr.campus_id from memberships m join membership_roles mr on mr.membership_id = m.id where m.user_id = u and mr.campus_id is not null limit 1),
          (select id from campuses order by created_at limit 1)) as campus
        from unnest(array[${inList(ids)}]::uuid[]) as u`)
    ).rows;
    for (const r of rows) out.set(r.campus, [...(out.get(r.campus) ?? []), r.id]);
    return out;
  }

  /** Adds my message to each thread, marks it read for me, and notifies the other people. */
  private async deliver(
    tx: Tx,
    a: Actor,
    threads: { id: string; other: string }[],
    body: string,
    link: (threadId: string) => string,
    fileId?: string,
  ) {
    const ids = inList(threads.map((t) => t.id));
    // Only a single conversation carries a file (messages to a role are text only).
    const file = fileId && threads.length === 1 ? await this.unsentFile(tx, a, fileId) : undefined;
    await tx.execute(sql`
      insert into dm_messages (institution_id, thread_id, sender_user_id, body, file_id)
      select ${a.institutionId}, t, ${a.userId}, ${body.trim()}, ${file ? fileId : null}::uuid from unnest(array[${ids}]::uuid[]) as t`);
    await tx.execute(sql`
      insert into dm_reads (institution_id, thread_id, user_id, last_read_at)
      select ${a.institutionId}, t, ${a.userId}, now() from unnest(array[${ids}]::uuid[]) as t
      on conflict (thread_id, user_id) do update set last_read_at = now()`);
    const [me] = (
      await tx.execute<{ name: string }>(
        sql`select display_name as name from users where id = ${a.userId}`,
      )
    ).rows;
    const linkOf = new Map(threads.map((t) => [t.other, link(t.id)]));
    for (const [campusId, users] of await this.campusesFor(
      tx,
      a,
      threads.map((t) => t.other),
    )) {
      // One notification row per distinct link; a single thread keeps its own link.
      const byLink = new Map<string, string[]>();
      for (const u of users) {
        const l = linkOf.get(u) ?? '/messages';
        byLink.set(l, [...(byLink.get(l) ?? []), u]);
      }
      for (const [l, to] of byLink)
        await notifyUsers(tx, a.institutionId, to, {
          kind: 'message',
          title: `New message from ${me?.name ?? 'someone'}`,
          body: snippet(gist(body, file)),
          link: l,
          campusId,
        });
    }
  }

  /** Opens (or finds) the conversation between me and each person. */
  private async threadsWith(tx: Tx, a: Actor, others: string[]) {
    if (!others.length) return [];
    await tx.execute(sql`
      insert into dm_threads (institution_id, id, user_a, user_b)
      select ${a.institutionId}, uuidv7(), least(${a.userId}::uuid, u), greatest(${a.userId}::uuid, u)
      from unnest(array[${inList(others)}]::uuid[]) as u
      on conflict (institution_id, user_a, user_b) do nothing`);
    return (
      await tx.execute<{ id: string; other: string }>(sql`
        select id, case when user_a = ${a.userId} then user_b else user_a end as other from dm_threads
        where ${a.userId} in (user_a, user_b)
          and (case when user_a = ${a.userId} then user_b else user_a end) in (${inList(others)})`)
    ).rows;
  }

  /** A file I uploaded and have not sent yet; anything else is "not found". */
  private async unsentFile(tx: Tx, a: Actor, fileId: string) {
    const [f] = (
      await tx.execute<{ kind: string; name: string; duration: number | null }>(sql`
        select kind, original_name as name, duration_s as duration from dm_files f
        where f.id = ${fileId} and f.uploaded_by = ${a.userId}
          and not exists (select 1 from dm_messages m where m.file_id = f.id)`)
    ).rows;
    if (!f) throw new AppError('RESOURCE_NOT_FOUND');
    return f;
  }

  /** Whether this server can keep files: without it, attaching and voice messages cannot work. */
  abilities() {
    return { files: this.store !== null };
  }

  /**
   * Stores a file for a chat message (sent afterwards with its id). What it is comes from its bytes;
   * each kind has a size cap. ponytail: no per-school storage limit (owner, 2026-12-02: decide before
   * launch); files picked but never sent are kept, add a nightly sweep if they pile up.
   */
  async upload(a: Actor, name: string, body: Buffer, voice: boolean, duration?: number) {
    if (!this.store) throw new AppError('STORAGE_NOT_CONFIGURED');
    const type = sniffChat(body, name, voice);
    if (!type) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    if (body.length > CHAT_LIMITS[type.kind]) throw new AppError('PAYLOAD_TOO_LARGE');
    const seconds = voice ? Math.min(Math.max(Math.round(duration ?? 0), 0), VOICE_MAX_S) : null;
    const id = randomUUID();
    const key = `${a.institutionId}/${id}`;
    await this.store.put(key, body, type.contentType);
    await this.tenant(a, (tx) =>
      tx.execute(sql`
        insert into dm_files (institution_id, id, uploaded_by, kind, content_type, size_bytes, original_name, storage_key, duration_s)
        values (${a.institutionId}, ${id}, ${a.userId}, ${type.kind}, ${type.contentType}, ${body.length}, ${name.slice(0, 200) || 'file'}, ${key}, ${seconds})`),
    );
    return { id, kind: type.kind, contentType: type.contentType, sizeBytes: body.length };
  }

  /**
   * A chat file's bytes. The database decides who may see the row (uploader, the two people in the
   * chat, or review mode), so anyone else gets "not found".
   */
  async file(a: Actor, id: string, review = false) {
    if (!this.store) throw new AppError('STORAGE_NOT_CONFIGURED');
    const run = review ? this.reviewing.bind(this) : this.tenant.bind(this);
    const [f] = await run(
      a,
      async (tx) =>
        (
          await tx.execute<{
            kind: string;
            content_type: string;
            storage_key: string;
            original_name: string;
          }>(
            sql`select kind, content_type, storage_key, original_name from dm_files where id = ${id}`,
          )
        ).rows,
    );
    if (!f) throw new AppError('RESOURCE_NOT_FOUND');
    const body = await this.store.get(f.storage_key);
    if (!body) throw new AppError('RESOURCE_NOT_FOUND');
    return { body, kind: f.kind, contentType: f.content_type, name: f.original_name };
  }

  /** People I may start a conversation with, optionally filtered by name. */
  recipients(a: Actor, q?: string) {
    return this.tenant(a, async (tx) => {
      const me = await this.profile(tx, a.userId);
      if (!me.any) return [];
      return (
        await tx.execute<{ id: string; name: string; kind: string }>(sql`
          select u.id, u.display_name as name, k.kind from users u
          join memberships m on m.user_id = u.id and m.status = 'active'
          cross join lateral (select case when bool_or(r.key not in ('student', 'guardian')) then 'staff'
              when bool_or(r.key = 'student') then 'student' else 'guardian' end as kind
            from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
            where mr.membership_id = m.id) k
          where u.id <> ${a.userId} and u.display_name ilike ${like(q ?? '')}
            and ${startable(me, sql`u.id`)}
          order by u.display_name limit 200`)
      ).rows;
    });
  }

  /**
   * Everything sent to me so far has reached my Edura (the grey double tick). Returns the
   * conversations where that changed, so their senders can be told. Up to the newest message seen,
   * not now(), so a message committed during this transaction is not counted before it is read.
   */
  private async markDelivered(tx: Tx, a: Actor) {
    return (
      await tx.execute<{ id: string; other: string }>(sql`
        with due as (
          select t.id, case when t.user_a = ${a.userId} then t.user_b else t.user_a end as other, l.upto
          from dm_threads t
          cross join lateral (select max(m.created_at) as upto from dm_messages m
            where m.thread_id = t.id and m.sender_user_id <> ${a.userId}) l
          left join dm_reads x on x.thread_id = t.id and x.user_id = ${a.userId}
          where ${a.userId} in (t.user_a, t.user_b)
            and l.upto > greatest(coalesce(x.last_read_at, 'epoch'), coalesce(x.last_delivered_at, 'epoch'))),
        up as (
          insert into dm_reads (institution_id, thread_id, user_id, last_read_at, last_delivered_at)
          select ${a.institutionId}, id, ${a.userId}, 'epoch', upto from due
          on conflict (thread_id, user_id) do update set last_delivered_at = excluded.last_delivered_at)
        select id, other from due`)
    ).rows;
  }

  /** Re-read prompts for the other side of these conversations (their ticks changed). */
  private told(threads: { id: string; other: string }[]) {
    for (const t of threads) this.live.tell(t.other, { threadId: t.id });
  }

  /** My Edura is online (an open live stream): mark what was sent to me as delivered. */
  async delivered(a: Actor) {
    this.told(await this.tenant(a, (tx) => this.markDelivered(tx, a)));
  }

  /** "Typing…" to the other person in a conversation I am part of. Nothing is stored. */
  async typing(a: Actor, id: string) {
    const [t] = await this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{ other: string }>(
            sql`select case when user_a = ${a.userId} then user_b else user_a end as other from dm_threads where id = ${id} and ${a.userId} in (user_a, user_b)`,
          )
        ).rows,
    );
    if (!t) throw new AppError('RESOURCE_NOT_FOUND');
    this.live.tell(t.other, { threadId: id, typing: true });
  }

  async threads(a: Actor) {
    const [rows, due] = await this.tenant(a, async (tx) => {
      const due = await this.markDelivered(tx, a);
      const r = await tx.execute<{
        id: string;
        other_id: string;
        other: string;
        last_body: string | null;
        last_at: string | null;
        last_kind: string | null;
        last_file: string | null;
        last_duration: number | null;
        unread: number;
      }>(sql`
        select t.id, o.id as other_id, o.display_name as other,
          l.body as last_body, to_json(l.created_at)#>>'{}' as last_at,
          l.kind as last_kind, l.name as last_file, l.duration as last_duration,
          (select count(*)::int from dm_messages m where m.thread_id = t.id and m.sender_user_id <> ${a.userId}
             and m.created_at > coalesce((select last_read_at from dm_reads x where x.thread_id = t.id and x.user_id = ${a.userId}), 'epoch')) as unread
        from dm_threads t join users o on o.id = case when t.user_a = ${a.userId} then t.user_b else t.user_a end
        left join lateral (select m.body, m.created_at, f.kind, f.original_name as name, f.duration_s as duration
          from dm_messages m left join dm_files f on f.id = m.file_id
          where m.thread_id = t.id order by m.created_at desc limit 1) l on true
        where ${a.userId} in (t.user_a, t.user_b)
        order by last_at desc nulls last`);
      return [r.rows, due] as const;
    });
    this.told(due);
    return rows.map((x) => ({
      id: x.id,
      with: { id: x.other_id, name: x.other },
      last:
        x.last_body === null
          ? null
          : snippet(
              gist(
                x.last_body,
                x.last_kind
                  ? { kind: x.last_kind, name: x.last_file ?? 'file', duration: x.last_duration }
                  : undefined,
              ),
            ),
      lastAt: x.last_at,
      unread: x.unread,
    }));
  }

  /** How many messages to me I have not read yet (the Inbox icon's number). */
  async unread(a: Actor) {
    const [n, due] = await this.tenant(a, async (tx) => {
      const due = await this.markDelivered(tx, a);
      const [r] = (
        await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from dm_messages m join dm_threads t on t.id = m.thread_id
          left join dm_reads x on x.thread_id = t.id and x.user_id = ${a.userId}
          where ${a.userId} in (t.user_a, t.user_b) and m.sender_user_id <> ${a.userId}
            and m.created_at > coalesce(x.last_read_at, 'epoch')`)
      ).rows;
      return [r?.n ?? 0, due] as const;
    });
    this.told(due);
    return { count: n };
  }

  /** Starts (or continues) the conversation with someone and sends the first message. */
  async open(a: Actor, toUserId: string, body: string, fileId?: string) {
    const t = await this.tenant(a, async (tx) => {
      const me = await this.profile(tx, a.userId);
      // Starting needs my own right; an existing conversation only needs the reply rule.
      const [existing] = await this.threadsWithIfAny(tx, a, toUserId);
      const allowed = existing
        ? await this.canReply(tx, a.userId, toUserId)
        : await this.may(tx, me, toUserId);
      if (!allowed) throw new AppError('AUTHZ_PERMISSION_DENIED');
      const [t] = await this.threadsWith(tx, a, [toUserId]);
      if (!t) throw new AppError('AUTHZ_PERMISSION_DENIED');
      await this.deliver(tx, a, [t], body, (id) => `/messages/${id}`, fileId);
      return t;
    });
    this.live.published(a.userId, [t]);
    return { id: t.id };
  }

  private async threadsWithIfAny(tx: Tx, a: Actor, other: string) {
    return (
      await tx.execute<{ id: string }>(sql`
        select id from dm_threads where user_a = least(${a.userId}::uuid, ${other}::uuid)
          and user_b = greatest(${a.userId}::uuid, ${other}::uuid)`)
    ).rows;
  }

  /** Messages in a conversation I am part of (anyone else's is "not found"); opening it marks it read. */
  async thread(a: Actor, id: string) {
    const out = await this.tenant(a, async (tx) => {
      const [t] = (
        await tx.execute<{ other_id: string; other: string }>(sql`
        select o.id as other_id, o.display_name as other from dm_threads t join users o on o.id = case when t.user_a = ${a.userId} then t.user_b else t.user_a end where t.id = ${id} and ${a.userId} in (t.user_a, t.user_b)`)
      ).rows;
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      // My ticks: up to when the other person's Edura received (grey) and read (blue) this chat.
      const messages = (
        await tx.execute<
          {
            id: string;
            sender: string;
            body: string;
            at: string;
            status: 'sent' | 'delivered' | 'read';
          } & FileRow
        >(sql`
          select * from (select m.id, m.sender_user_id as sender, m.body, (to_json(m.created_at)#>>'{}') as at, m.created_at,
              case when m.created_at <= o.last_read_at then 'read'
                when m.created_at <= o.last_delivered_at then 'delivered' else 'sent' end as status,
              ${FILE_COLS}
            from dm_messages m left join dm_reads o on o.thread_id = m.thread_id and o.user_id = ${t.other_id}
            left join dm_files f on f.id = m.file_id
            where m.thread_id = ${id} order by m.created_at desc limit 100) x order by created_at`)
      ).rows;
      const [fresh] = (
        await tx.execute<{ yes: boolean }>(sql`
          select exists (select 1 from dm_messages m where m.thread_id = ${id} and m.sender_user_id <> ${a.userId}
            and m.created_at > coalesce((select last_read_at from dm_reads where thread_id = ${id} and user_id = ${a.userId}), 'epoch')) as yes`)
      ).rows;
      await tx.execute(sql`
        insert into dm_reads (institution_id, thread_id, user_id, last_read_at) values (${a.institutionId}, ${id}, ${a.userId}, now())
        on conflict (thread_id, user_id) do update set last_read_at = now()`);
      return {
        with: { id: t.other_id, name: t.other },
        canSend: await this.canReply(tx, a.userId, t.other_id),
        messages: messages.map((m) => ({
          id: m.id,
          mine: m.sender === a.userId,
          body: m.body,
          at: m.at,
          file: fileOf(m),
          ...(m.sender === a.userId ? { status: m.status } : {}),
        })),
        fresh: Boolean(fresh?.yes),
      };
    });
    // I just read new messages: their sender's ticks turn blue.
    const { fresh, ...thread } = out;
    if (fresh) this.live.tell(thread.with.id, { threadId: id });
    return thread;
  }

  async send(a: Actor, id: string, body: string, fileId?: string) {
    const other = await this.tenant(a, async (tx) => {
      const [t] = (
        await tx.execute<{ other: string }>(
          sql`select case when user_a = ${a.userId} then user_b else user_a end as other from dm_threads where id = ${id} and ${a.userId} in (user_a, user_b)`,
        )
      ).rows;
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      // Checked on every message: the link between them may have ended since the first one.
      if (!(await this.canReply(tx, a.userId, t.other)))
        throw new AppError('AUTHZ_PERMISSION_DENIED');
      await this.deliver(tx, a, [{ id, other: t.other }], body, (x) => `/messages/${x}`, fileId);
      return t.other;
    });
    this.live.published(a.userId, [{ id, other }]);
  }

  /**
   * What I can send one message to: the whole-school choices for whoever manages a campus, my own
   * classes for a teacher, and my own lists for either. Students and guardians get nothing.
   */
  broadcastOptions(a: Actor) {
    return this.tenant(a, async (tx) => {
      const me = await this.profile(tx, a.userId);
      const manages = me.superAdmin || me.admin !== null;
      const none = { everyone: false, roles: [], campuses: [], classes: [], years: [], groups: [] };
      if (!manages && !me.staff) return { ...none, lists: false };
      const scope: Scope = me.superAdmin ? 'all' : (me.admin ?? 'all');
      const roles = manages
        ? (
            await tx.execute<{ id: string; name: string }>(
              sql`select id, name from roles order by name`,
            )
          ).rows
        : [];
      const campuses = manages
        ? (
            await tx.execute<{ id: string; name: string }>(
              sql`select id, name from campuses where status = 'active' and ${inScope(sql`id`, scope)} order by created_at`,
            )
          ).rows
        : [];
      // This year's classes. A teacher is offered those with a student they may write to.
      const classes = (
        await tx.execute<{
          id: string;
          name: string;
          section: string;
          campus_id: string;
          campus: string;
        }>(sql`
          select c.id, c.name, sec.name as section, c.campus_id, ca.name as campus
          from classes c join sections sec on sec.id = c.section_id
          join academic_sessions y on y.id = c.session_id and y.is_current
          join campuses ca on ca.id = c.campus_id
          where ${inScope(sql`c.campus_id`, scope)} ${
            manages
              ? sql``
              : // Aliased `ce`: startable() has its own `e` inside, which would hide this one.
                sql`and exists (select 1 from class_enrolments ce where ce.class_id = c.id
                  and ce.session_id = c.session_id and ce.status = 'enrolled' and ${startable(me, sql`ce.student_user_id`)})`
          }
          order by c.level nulls last, c.name, sec.name`)
      ).rows;
      const several = new Set(classes.map((c) => c.campus_id)).size > 1;
      return {
        everyone: manages,
        lists: true,
        roles,
        campuses,
        classes: classes.map((c) => ({
          id: c.id,
          campusId: c.campus_id,
          label: `${c.name} · ${c.section}${several ? ` (${c.campus})` : ''}`,
        })),
        years: manages ? [...new Set(classes.map((c) => c.name))] : [],
        groups: (
          await tx.execute<{ id: string; name: string; count: number }>(sql`
            select g.id, g.name, (select count(*)::int from message_group_members m where m.group_id = g.id) as count
            from message_groups g where g.created_by = ${a.userId} order by g.name`)
        ).rows,
      };
    });
  }

  /** The user ids an audience stands for right now: active, not me, and people I may write to. */
  private async audience(tx: Tx, a: Actor, to: Audience): Promise<string[]> {
    const me = await this.profile(tx, a.userId);
    const manages = me.superAdmin || me.admin !== null;
    if (!manages && !(me.staff && TEACHER_AUDIENCES.has(to.kind)))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    const mine: Scope = me.superAdmin ? 'all' : (me.admin ?? 'all');
    if (to.campusId && mine !== 'all' && !mine.includes(to.campusId))
      throw new AppError('CAMPUS_NOT_ALLOWED');
    const scope: Scope = to.campusId ? [to.campusId] : mine;

    const x = sql`m.user_id`;
    const found = async (q: SQL) => {
      if (!(await tx.execute(q)).rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    };
    /** Enrolled this year in one of the classes matching `which`. */
    const enrolled = (student: SQL, which: SQL) => sql`exists (select 1 from class_enrolments e
      join classes c on c.id = e.class_id and c.session_id = e.session_id
      join academic_sessions y on y.id = c.session_id and y.is_current
      where e.student_user_id = ${student} and e.status = 'enrolled' and ${which}
        and ${inScope(sql`c.campus_id`, scope)})`;
    const parentOf = (child: SQL) => sql`exists (select 1 from guardian_links g
      join students s on s.user_id = g.student_user_id and s.archived_at is null
      join memberships cm on cm.user_id = g.student_user_id and cm.status = 'active'
      where g.guardian_user_id = ${x} and ${child})`;

    let who: SQL;
    switch (to.kind) {
      case 'role':
        await found(sql`select 1 from roles where id = ${to.roleId}`);
        who = sql`exists (select 1 from membership_roles mr where mr.membership_id = m.id and mr.role_id = ${to.roleId})
          and ${scope === 'all' ? sql`true` : inCampuses(x, scope)}`;
        break;
      case 'staff':
        who = sql`exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
          where mr.membership_id = m.id and r.key not in ('student', 'guardian')
            and (mr.campus_id is null or ${inScope(sql`mr.campus_id`, scope)}))`;
        break;
      case 'students':
        who = sql`exists (select 1 from students s where s.user_id = ${x} and s.archived_at is null
          and ${inScope(sql`s.campus_id`, scope)})`;
        break;
      case 'guardians':
        who = parentOf(inScope(sql`s.campus_id`, scope));
        break;
      case 'class':
        await found(sql`select 1 from classes where id = ${to.classId}`);
        who = enrolled(x, sql`c.id = ${to.classId}`);
        break;
      case 'class_guardians':
        await found(sql`select 1 from classes where id = ${to.classId}`);
        who = parentOf(enrolled(sql`g.student_user_id`, sql`c.id = ${to.classId}`));
        break;
      case 'year':
        who = enrolled(x, sql`c.name = ${to.year}`);
        break;
      case 'year_guardians':
        who = parentOf(enrolled(sql`g.student_user_id`, sql`c.name = ${to.year}`));
        break;
      case 'group':
        await found(
          sql`select 1 from message_groups where id = ${to.groupId} and created_by = ${a.userId}`,
        );
        who = sql`exists (select 1 from message_group_members gm where gm.group_id = ${to.groupId} and gm.user_id = ${x})
          and ${to.campusId ? inCampuses(x, scope) : sql`true`}`;
        break;
    }
    return (
      await tx.execute<{ id: string }>(sql`
        select m.user_id as id from memberships m join users u on u.id = m.user_id
        where m.status = 'active' and m.user_id <> ${a.userId} and ${who} and ${startable(me, x)}
        order by u.display_name, m.user_id`)
    ).rows.map((r) => r.id);
  }

  /** How many a message would reach, and the first few names, before anything is sent. */
  preview(a: Actor, to: Audience) {
    return this.tenant(a, async (tx) => {
      const ids = await this.audience(tx, a, to);
      const names = ids.length
        ? (
            await tx.execute<{ name: string }>(
              sql`select display_name as name from users where id in (${inList(ids.slice(0, 5))}) order by display_name`,
            )
          ).rows.map((r) => r.name)
        : [];
      return { count: ids.length, names };
    });
  }

  /**
   * Sends one message to each person of an audience, each in their own private conversation so
   * replies come back only to me (spec §4).
   */
  async broadcast(a: Actor, to: Audience, body: string) {
    const threads = await this.tenant(a, async (tx) => {
      const ids = await this.audience(tx, a, to);
      // ponytail: one transaction for the whole audience; split into batches past ~5,000 people.
      const threads = await this.threadsWith(tx, a, ids);
      if (threads.length) await this.deliver(tx, a, threads, body, () => '/messages');
      return threads;
    });
    this.live.published(a.userId, threads);
    return { sent: threads.length };
  }

  /** My own lists, with who is on each. */
  groups(a: Actor) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{
          id: string;
          name: string;
          user_id: string | null;
          who: string | null;
        }>(sql`
          select g.id, g.name, gm.user_id, u.display_name as who from message_groups g
          left join message_group_members gm on gm.group_id = g.id
          left join users u on u.id = gm.user_id
          where g.created_by = ${a.userId} order by g.name, g.id, u.display_name`)
      ).rows;
      const out = new Map<
        string,
        { id: string; name: string; members: { id: string; name: string }[] }
      >();
      for (const r of rows) {
        const g = out.get(r.id) ?? { id: r.id, name: r.name, members: [] };
        out.set(r.id, g);
        if (r.user_id) g.members.push({ id: r.user_id, name: r.who ?? '' });
      }
      return [...out.values()];
    });
  }

  /** Creates my list, or replaces the name and members of one (`id`). */
  saveGroup(a: Actor, input: { name: string; userIds: string[] }, id?: string) {
    return this.tenant(a, async (tx) => {
      const me = await this.profile(tx, a.userId);
      if (!me.superAdmin && !me.staff && me.admin === null)
        throw new AppError('AUTHZ_PERMISSION_DENIED');
      const ids = [...new Set(input.userIds)].filter((u) => u !== a.userId);
      const invalid = (path: string, message: string) =>
        new AppError('VALIDATION_FAILED', [{ path, message }]);
      if (!ids.length) throw invalid('userIds', 'choose at least one person');
      if (ids.length > GROUP_MAX)
        throw invalid('userIds', `a list holds at most ${GROUP_MAX} people`);
      const allowed = (
        await tx.execute<{ id: string }>(sql`
          select m.user_id as id from memberships m where m.status = 'active'
            and m.user_id in (${inList(ids)}) and ${startable(me, sql`m.user_id`)}`)
      ).rows.length;
      if (allowed !== ids.length)
        throw invalid('userIds', 'the list has someone you cannot send messages to');
      const taken = await tx.execute(sql`
        select 1 from message_groups where created_by = ${a.userId} and lower(name) = lower(${input.name})
          ${id ? sql`and id <> ${id}` : sql``}`);
      if (taken.rows.length) throw invalid('name', 'you already have a list with this name');
      let group = id;
      if (group) {
        const r = await tx.execute(sql`
          update message_groups set name = ${input.name} where id = ${group} and created_by = ${a.userId} returning id`);
        if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
        await tx.execute(sql`delete from message_group_members where group_id = ${group}`);
      } else {
        const r = await tx.execute<{ id: string }>(sql`
          insert into message_groups (institution_id, id, name, created_by)
          values (${a.institutionId}, uuidv7(), ${input.name}, ${a.userId}) returning id`);
        group = r.rows[0]?.id as string;
      }
      await tx.execute(sql`
        insert into message_group_members (institution_id, group_id, user_id)
        select ${a.institutionId}, ${group}::uuid, u from unnest(array[${inList(ids)}]::uuid[]) as u`);
      return { id: group };
    });
  }

  deleteGroup(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(
        sql`delete from message_groups where id = ${id} and created_by = ${a.userId} returning id`,
      );
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    });
  }

  /**
   * Review mode: the database lets this transaction read every conversation in the organization.
   * A search over all of them stops after 5 s rather than hold a shared connection.
   */
  private reviewing<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.tenant(a, async (tx) => {
      await tx.execute(
        sql`select set_config('app.dm_review', 'on', true), set_config('statement_timeout', '5s', true)`,
      );
      return fn(tx);
    });
  }

  /** Super admin: every conversation matching the filters, newest first. Audited. */
  review(a: Actor, f: ReviewFilter) {
    return this.reviewing(a, async (tx) => {
      const day = (col: SQL) => sql`(${col} at time zone 'Asia/Karachi')::date`;
      const has = (cond: SQL) =>
        sql`exists (select 1 from dm_messages m where m.thread_id = t.id and ${cond})`;
      const where: SQL[] = [sql`true`];
      if (f.person)
        where.push(
          sql`(ua.display_name ilike ${like(f.person)} or ub.display_name ilike ${like(f.person)})`,
        );
      if (f.roleId)
        where.push(sql`exists (select 1 from memberships m2 join membership_roles mr2 on mr2.membership_id = m2.id
          where m2.user_id in (t.user_a, t.user_b) and mr2.role_id = ${f.roleId})`);
      if (f.campusId)
        where.push(
          sql`(${inCampuses(sql`t.user_a`, [f.campusId])} or ${inCampuses(sql`t.user_b`, [f.campusId])})`,
        );
      if (f.from) where.push(has(sql`${day(sql`m.created_at`)} >= ${f.from}::date`));
      if (f.to) where.push(has(sql`${day(sql`m.created_at`)} <= ${f.to}::date`));
      // Messages first, then their chats: lets the trigram index find the words.
      if (f.q)
        where.push(
          sql`t.id in (select m.thread_id from dm_messages m where m.body ilike ${like(f.q)})`,
        );
      const rows = (
        await tx.execute<{
          id: string;
          a_id: string;
          a_name: string;
          b_id: string;
          b_name: string;
          n: number;
          last_at: string | null;
          hit: string | null;
        }>(sql`
          select t.id, ua.id as a_id, ua.display_name as a_name, ub.id as b_id, ub.display_name as b_name,
            (select count(*)::int from dm_messages m where m.thread_id = t.id) as n,
            (select to_json(max(created_at))#>>'{}' from dm_messages m where m.thread_id = t.id) as last_at,
            (select body from dm_messages m where m.thread_id = t.id
              ${f.q ? sql`and m.body ilike ${like(f.q)}` : sql``} order by created_at desc limit 1) as hit
          from dm_threads t join users ua on ua.id = t.user_a join users ub on ub.id = t.user_b
          where ${sql.join(where, sql` and `)}
          order by last_at desc nulls last limit 200`)
      ).rows;
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'messages.review.search',
        entityType: 'dm_thread',
        meta: { filters: f, results: rows.length },
      });
      return rows.map((r) => ({
        id: r.id,
        people: [
          { id: r.a_id, name: r.a_name },
          { id: r.b_id, name: r.b_name },
        ],
        messages: r.n,
        lastAt: r.last_at,
        snippet: r.hit ? snippet(r.hit) : null,
      }));
    });
  }

  /** Super admin: one whole conversation, read-only; does not mark it read for anyone. Audited. */
  reviewThread(a: Actor, id: string) {
    return this.reviewing(a, async (tx) => {
      const [t] = (
        await tx.execute<{ a_id: string; a_name: string; b_id: string; b_name: string }>(sql`
          select ua.id as a_id, ua.display_name as a_name, ub.id as b_id, ub.display_name as b_name
          from dm_threads t join users ua on ua.id = t.user_a join users ub on ub.id = t.user_b where t.id = ${id}`)
      ).rows;
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      // ponytail: whole history in one page; paginate when a chat passes a few thousand messages.
      const messages = (
        await tx.execute<{ id: string; sender: string; body: string; at: string } & FileRow>(sql`
          select m.id, m.sender_user_id as sender, m.body, (to_json(m.created_at)#>>'{}') as at, ${FILE_COLS}
          from dm_messages m left join dm_files f on f.id = m.file_id
          where m.thread_id = ${id} order by m.created_at limit 5000`)
      ).rows.map(({ file_id, file_kind, file_name, file_size, file_duration, ...m }) => ({
        ...m,
        file: fileOf({ file_id, file_kind, file_name, file_size, file_duration }),
      }));
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'messages.review.open',
        entityType: 'dm_thread',
        entityId: id,
        meta: { people: [t.a_id, t.b_id] },
      });
      return {
        people: [
          { id: t.a_id, name: t.a_name },
          { id: t.b_id, name: t.b_name },
        ],
        messages,
      };
    });
  }
}
