import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';

interface Kinds {
  any: boolean;
  student: boolean;
  guardian: boolean;
  staff: boolean;
}
const snippet = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}...` : s);

/**
 * One-to-one messages. Who may write to whom is decided here on the server (a student never
 * messages another student); the database separately makes every conversation visible only to its
 * two participants.
 */
@Injectable()
export class MessagesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  private async kinds(tx: Tx, userId: string): Promise<Kinds> {
    const [k] = (
      await tx.execute<{
        student: boolean | null;
        guardian: boolean | null;
        staff: boolean | null;
        n: number;
      }>(sql`
        select bool_or(r.key = 'student') as student, bool_or(r.key = 'guardian') as guardian,
               bool_or(r.key not in ('student', 'guardian')) as staff, count(*)::int as n
        from memberships m join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where m.user_id = ${userId} and m.status = 'active'`)
    ).rows;
    return {
      any: (k?.n ?? 0) > 0,
      student: Boolean(k?.student),
      guardian: Boolean(k?.guardian),
      staff: Boolean(k?.staff),
    };
  }

  private async manages(tx: Tx, userId: string) {
    const r = await tx.execute(sql`
      select 1 from memberships m join membership_roles mr on mr.membership_id = m.id
      join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
      where m.user_id = ${userId} and rp.permission_key = 'people:manage' limit 1`);
    return r.rows.length > 0;
  }

  /**
   * Staff may message staff. A student or guardian may be messaged by (and may message) a member of
   * staff who teaches that student, or who manages people. Student to student, guardian to
   * guardian and student to guardian are never allowed.
   */
  private async canMessage(tx: Tx, me: string, other: string): Promise<boolean> {
    if (me === other) return false;
    const [a, b] = await Promise.all([this.kinds(tx, me), this.kinds(tx, other)]);
    if (!a.any || !b.any) return false;
    if (a.staff && b.staff) return true;
    const staffId =
      a.staff && (b.student || b.guardian)
        ? me
        : b.staff && (a.student || a.guardian)
          ? other
          : null;
    if (!staffId) return false;
    const person = staffId === me ? other : me;
    const personKinds = staffId === me ? b : a;
    if (await this.manages(tx, staffId)) return true;
    const r = personKinds.student
      ? await tx.execute(
          sql`select 1 from enrollments e join courses c on c.id = e.course_id where e.student_user_id = ${person} and c.teacher_user_id = ${staffId} limit 1`,
        )
      : await tx.execute(sql`
          select 1 from guardian_links gl join enrollments e on e.student_user_id = gl.student_user_id
          join courses c on c.id = e.course_id where gl.guardian_user_id = ${person} and c.teacher_user_id = ${staffId} limit 1`);
    return r.rows.length > 0;
  }

  /** The notification belongs to a campus: mine if I am in one, else the recipient's student campus, else the first. */
  private async campusFor(tx: Tx, a: Actor, recipient: string): Promise<string> {
    if ('campusId' in a.campus) return a.campus.campusId;
    const r = await tx.execute<{ id: string }>(sql`
      select coalesce((select campus_id from students where user_id = ${recipient}), (select id from campuses order by created_at limit 1)) as id`);
    return (r.rows[0] as { id: string }).id;
  }

  /** People I may start a conversation with, optionally filtered by name. */
  recipients(a: Actor, q?: string) {
    return this.tenant(a, async (tx) => {
      const me = await this.kinds(tx, a.userId);
      const like = q ? `%${q.replace(/[%_\\]/g, '\\$&')}%` : '%';
      const named = sql`u.display_name ilike ${like}`;
      const rows: { id: string; name: string; kind: string }[] = [];
      const add = async (kind: string, query: ReturnType<typeof sql>) => {
        for (const r of (await tx.execute<{ id: string; name: string }>(query)).rows)
          rows.push({ ...r, kind });
      };
      if (me.staff) {
        await add(
          'staff',
          sql`select distinct u.id, u.display_name as name from memberships m join users u on u.id = m.user_id
          where m.status = 'active' and u.id <> ${a.userId} and ${named}
            and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id where mr.membership_id = m.id and r.key not in ('student', 'guardian'))
          order by name limit 100`,
        );
        const all = await this.manages(tx, a.userId);
        await add(
          'student',
          sql`select distinct u.id, u.display_name as name from students s join users u on u.id = s.user_id join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
          where ${named} ${all ? sql`` : sql`and exists (select 1 from enrollments e join courses c on c.id = e.course_id where e.student_user_id = s.user_id and c.teacher_user_id = ${a.userId})`} order by name limit 100`,
        );
        await add(
          'guardian',
          sql`select distinct u.id, u.display_name as name from guardian_links gl join users u on u.id = gl.guardian_user_id join memberships m on m.institution_id = gl.institution_id and m.user_id = gl.guardian_user_id and m.status = 'active'
          where ${named} ${all ? sql`` : sql`and exists (select 1 from enrollments e join courses c on c.id = e.course_id where e.student_user_id = gl.student_user_id and c.teacher_user_id = ${a.userId})`} order by name limit 100`,
        );
      } else if (me.student || me.guardian) {
        const kids = me.student
          ? sql`${a.userId}`
          : sql`(select gl.student_user_id from guardian_links gl where gl.guardian_user_id = ${a.userId})`;
        await add(
          'staff',
          sql`select distinct u.id, u.display_name as name from enrollments e join courses c on c.id = e.course_id join users u on u.id = c.teacher_user_id
          where e.student_user_id ${me.student ? sql`= ${a.userId}` : sql`in ${kids}`} and ${named} order by name limit 100`,
        );
      }
      return rows.sort((x, y) => x.name.localeCompare(y.name));
    });
  }

  threads(a: Actor) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        id: string;
        other_id: string;
        other: string;
        last_body: string | null;
        last_at: string | null;
        unread: number;
      }>(sql`
        select t.id, o.id as other_id, o.display_name as other,
          (select body from dm_messages m where m.thread_id = t.id order by created_at desc limit 1) as last_body,
          (select to_json(created_at)#>>'{}' from dm_messages m where m.thread_id = t.id order by created_at desc limit 1) as last_at,
          (select count(*)::int from dm_messages m where m.thread_id = t.id and m.sender_user_id <> ${a.userId}
             and m.created_at > coalesce((select last_read_at from dm_reads x where x.thread_id = t.id and x.user_id = ${a.userId}), 'epoch')) as unread
        from dm_threads t join users o on o.id = case when t.user_a = ${a.userId} then t.user_b else t.user_a end
        where ${a.userId} in (t.user_a, t.user_b)
        order by last_at desc nulls last`);
      return r.rows.map((x) => ({
        id: x.id,
        with: { id: x.other_id, name: x.other },
        last: x.last_body ? snippet(x.last_body) : null,
        lastAt: x.last_at,
        unread: x.unread,
      }));
    });
  }

  private async deliver(tx: Tx, a: Actor, threadId: string, to: string, body: string) {
    await tx.execute(
      sql`insert into dm_messages (institution_id, thread_id, sender_user_id, body) values (${a.institutionId}, ${threadId}, ${a.userId}, ${body.trim()})`,
    );
    await tx.execute(sql`
      insert into dm_reads (institution_id, thread_id, user_id, last_read_at) values (${a.institutionId}, ${threadId}, ${a.userId}, now())
      on conflict (thread_id, user_id) do update set last_read_at = now()`);
    const [me] = (
      await tx.execute<{ name: string }>(
        sql`select display_name as name from users where id = ${a.userId}`,
      )
    ).rows;
    await notifyUsers(tx, a.institutionId, [to], {
      kind: 'message',
      title: `New message from ${me?.name ?? 'someone'}`,
      body: snippet(body),
      link: `/messages/${threadId}`,
      campusId: await this.campusFor(tx, a, to),
    });
  }

  /** Starts (or continues) the conversation with someone and sends the first message. */
  open(a: Actor, toUserId: string, body: string) {
    return this.tenant(a, async (tx) => {
      if (!(await this.canMessage(tx, a.userId, toUserId)))
        throw new AppError('AUTHZ_PERMISSION_DENIED');
      const [x, y] = a.userId < toUserId ? [a.userId, toUserId] : [toUserId, a.userId];
      await tx.execute(
        sql`insert into dm_threads (institution_id, id, user_a, user_b) values (${a.institutionId}, ${randomUUID()}, ${x}, ${y}) on conflict (institution_id, user_a, user_b) do nothing`,
      );
      const [t] = (
        await tx.execute<{ id: string }>(
          sql`select id from dm_threads where user_a = ${x} and user_b = ${y}`,
        )
      ).rows;
      await this.deliver(tx, a, (t as { id: string }).id, toUserId, body);
      return { id: (t as { id: string }).id };
    });
  }

  /** Messages in a conversation I am part of (anyone else's is "not found"); opening it marks it read. */
  thread(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [t] = (
        await tx.execute<{ other_id: string; other: string }>(sql`
        select o.id as other_id, o.display_name as other from dm_threads t join users o on o.id = case when t.user_a = ${a.userId} then t.user_b else t.user_a end where t.id = ${id} and ${a.userId} in (t.user_a, t.user_b)`)
      ).rows;
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      const messages = (
        await tx.execute<{ id: string; sender: string; body: string; at: string }>(sql`
          select * from (select id, sender_user_id as sender, body, (to_json(created_at)#>>'{}') as at, created_at from dm_messages where thread_id = ${id} order by created_at desc limit 100) x order by created_at`)
      ).rows;
      await tx.execute(sql`
        insert into dm_reads (institution_id, thread_id, user_id, last_read_at) values (${a.institutionId}, ${id}, ${a.userId}, now())
        on conflict (thread_id, user_id) do update set last_read_at = now()`);
      return {
        with: { id: t.other_id, name: t.other },
        messages: messages.map((m) => ({
          id: m.id,
          mine: m.sender === a.userId,
          body: m.body,
          at: m.at,
        })),
      };
    });
  }

  send(a: Actor, id: string, body: string) {
    return this.tenant(a, async (tx) => {
      const [t] = (
        await tx.execute<{ other: string }>(
          sql`select case when user_a = ${a.userId} then user_b else user_a end as other from dm_threads where id = ${id} and ${a.userId} in (user_a, user_b)`,
        )
      ).rows;
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      // The relationship is checked again: it may have ended since the first message.
      if (!(await this.canMessage(tx, a.userId, t.other)))
        throw new AppError('AUTHZ_PERMISSION_DENIED');
      await this.deliver(tx, a, id, t.other, body);
    });
  }
}
