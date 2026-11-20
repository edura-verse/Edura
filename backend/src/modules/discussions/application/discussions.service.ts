import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { assertCourse } from '../../courses/application/courses.service.js';

/** What kind of person is asking: a student of the course, or staff (its teacher, or an administrator). */
export interface Who {
  student: boolean;
  /** Administrators (courses:manage) may use every course in the campus. */
  all: boolean;
}
const snippet = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}...` : s);
const STAFF = sql`exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
  join memberships m on m.id = mr.membership_id where m.user_id = p.author_user_id and r.key not in ('student', 'guardian'))`;

/** Course discussion: topics, replies, reactions and an accepted answer. Members are the course's people. */
@Injectable()
export class DiscussionsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** The course must be one this person belongs to; anyone else gets "not found". */
  private async member(tx: Tx, a: Actor, w: Who, courseId: string) {
    if (w.student) {
      const r = await tx.execute(
        sql`select 1 from enrollments where course_id = ${courseId} and student_user_id = ${a.userId}`,
      );
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    } else {
      await assertCourse(tx, { ...a, all: w.all }, courseId);
    }
  }

  private async channelOf(tx: Tx, a: Actor, w: Who, channelId: string) {
    const [c] = (
      await tx.execute<{
        id: string;
        course_id: string;
        campus_id: string;
        title: string;
        course: string;
      }>(sql`
        select d.id, d.course_id, d.campus_id, d.title, c.name as course from discussion_channels d join courses c on c.id = d.course_id where d.id = ${channelId}`)
    ).rows;
    if (!c) throw new AppError('RESOURCE_NOT_FOUND');
    await this.member(tx, a, w, c.course_id);
    return c;
  }

  /** Channels I can use, each with how many posts I have not read. Every course gets a General channel. */
  channels(a: Actor, w: Who) {
    return this.tenant(a, async (tx) => {
      const courseIds = (
        w.student
          ? await tx.execute<{ id: string }>(
              sql`select course_id as id from enrollments where student_user_id = ${a.userId}`,
            )
          : await tx.execute<{ id: string }>(
              sql`select id from courses ${w.all ? sql`` : sql`where teacher_user_id = ${a.userId}`}`,
            )
      ).rows.map((r) => r.id);
      if (!courseIds.length) return [];
      const list = inList(courseIds);
      await tx.execute(sql`
        insert into discussion_channels (institution_id, campus_id, course_id, title)
        select c.institution_id, c.campus_id, c.id, 'General' from courses c
        where c.id in (${list}) and not exists (select 1 from discussion_channels d where d.course_id = c.id)`);
      const r = await tx.execute<{
        id: string;
        title: string;
        course_id: string;
        course: string;
        unread: number;
        posts: number;
      }>(sql`
        select d.id, d.title, d.course_id, c.name as course,
          (select count(*)::int from discussion_posts p where p.channel_id = d.id and p.author_user_id <> ${a.userId}
             and p.created_at > coalesce((select last_read_at from channel_reads x where x.channel_id = d.id and x.user_id = ${a.userId}), 'epoch')) as unread,
          (select count(*)::int from discussion_posts p where p.channel_id = d.id) as posts
        from discussion_channels d join courses c on c.id = d.course_id where d.course_id in (${list}) order by c.name, d.created_at`);
      return r.rows.map((x) => ({
        id: x.id,
        title: x.title,
        courseId: x.course_id,
        course: x.course,
        unread: x.unread,
        posts: x.posts,
      }));
    });
  }

  createChannel(a: Actor, w: Who, courseId: string, title: string) {
    return this.tenant(a, async (tx) => {
      if (w.student) throw new AppError('AUTHZ_PERMISSION_DENIED');
      await this.member(tx, a, w, courseId);
      const id = randomUUID();
      await tx.execute(sql`
        insert into discussion_channels (institution_id, campus_id, id, course_id, title, created_by)
        select c.institution_id, c.campus_id, ${id}, c.id, ${title.trim()}, ${a.userId} from courses c where c.id = ${courseId}`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'discussion.channel_created',
        entityType: 'discussion_channel',
        entityId: id,
      });
      return { id };
    });
  }

  /** A channel with its newest topics, their replies and reactions. */
  channel(a: Actor, w: Who, channelId: string) {
    return this.tenant(a, async (tx) => {
      const c = await this.channelOf(tx, a, w, channelId);
      const tops = (
        await tx.execute<{
          id: string;
          title: string;
          body: string;
          at: string;
          author_id: string;
          author: string;
          staff: boolean;
        }>(sql`
          select p.id, p.title, p.body, (to_json(p.created_at)#>>'{}') as at, p.author_user_id as author_id, u.display_name as author, ${STAFF} as staff
          from discussion_posts p join users u on u.id = p.author_user_id
          where p.channel_id = ${channelId} and p.parent_id is null order by p.created_at desc limit 50`)
      ).rows;
      const ids = tops.map((t) => t.id);
      const list = inList(ids);
      const replies = ids.length
        ? (
            await tx.execute<{
              id: string;
              parent_id: string;
              body: string;
              accepted: boolean;
              at: string;
              author_id: string;
              author: string;
              staff: boolean;
            }>(sql`
              select p.id, p.parent_id, p.body, p.accepted, (to_json(p.created_at)#>>'{}') as at, p.author_user_id as author_id, u.display_name as author, ${STAFF} as staff
              from discussion_posts p join users u on u.id = p.author_user_id where p.parent_id in (${list}) order by p.created_at`)
          ).rows
        : [];
      const all = [...ids, ...replies.map((r) => r.id)];
      const react = all.length
        ? (
            await tx.execute<{ post_id: string; kind: string; n: number; mine: boolean }>(sql`
              select post_id, kind, count(*)::int as n, bool_or(user_id = ${a.userId}) as mine from discussion_reactions
              where post_id in (${sql.join(
                all.map((i) => sql`${i}`),
                sql`, `,
              )}) group by post_id, kind`)
          ).rows
        : [];
      const reactions = (id: string) => ({
        like: react.find((r) => r.post_id === id && r.kind === 'like') ?? null,
        helpful: react.find((r) => r.post_id === id && r.kind === 'helpful') ?? null,
      });
      const shape = (r: {
        id: string;
        at: string;
        author_id: string;
        author: string;
        staff: boolean;
      }) => ({
        id: r.id,
        at: r.at,
        author: { id: r.author_id, name: r.author, staff: r.staff, you: r.author_id === a.userId },
        reactions: Object.fromEntries(
          Object.entries(reactions(r.id)).map(([k, v]) => [
            k,
            { count: v?.n ?? 0, mine: v?.mine ?? false },
          ]),
        ),
      });
      return {
        channel: { id: c.id, title: c.title, course: c.course, courseId: c.course_id },
        moderator: !w.student,
        posts: tops.map((t) => ({
          ...shape(t),
          title: t.title,
          body: t.body,
          replies: replies
            .filter((r) => r.parent_id === t.id)
            .map((r) => ({ ...shape(r), body: r.body, accepted: r.accepted })),
        })),
      };
    });
  }

  /** A topic needs a title; a reply names the topic it answers. Tells the people who should know. */
  post(
    a: Actor,
    w: Who,
    channelId: string,
    input: { title?: string; body: string; parentId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const c = await this.channelOf(tx, a, w, channelId);
      let parentAuthor: string | null = null;
      if (input.parentId) {
        const [p] = (
          await tx.execute<{ author: string; parent_id: string | null; title: string }>(
            sql`select author_user_id as author, parent_id, title from discussion_posts where id = ${input.parentId} and channel_id = ${channelId}`,
          )
        ).rows;
        if (!p || p.parent_id) throw invalid('parentId', 'reply to a topic in this channel');
        parentAuthor = p.author;
      } else if (!input.title?.trim()) {
        throw invalid('title', 'give your topic a title');
      }
      const id = randomUUID();
      await tx.execute(sql`
        insert into discussion_posts (institution_id, campus_id, id, channel_id, parent_id, author_user_id, title, body)
        values (${a.institutionId}, ${c.campus_id}, ${id}, ${channelId}, ${input.parentId ?? null}, ${a.userId}, ${input.parentId ? null : input.title?.trim()}, ${input.body.trim()})`);

      let to: string[] = [];
      if (input.parentId) to = parentAuthor ? [parentAuthor] : [];
      else if (!w.student)
        to = (
          await tx.execute<{ id: string }>(
            sql`select student_user_id as id from enrollments where course_id = ${c.course_id}`,
          )
        ).rows.map((r) => r.id);
      else
        to = (
          await tx.execute<{ id: string }>(
            sql`select teacher_user_id as id from courses where id = ${c.course_id} and teacher_user_id is not null`,
          )
        ).rows.map((r) => r.id);
      await notifyUsers(
        tx,
        a.institutionId,
        to.filter((u) => u !== a.userId),
        {
          kind: 'discussion',
          title: input.parentId
            ? `New reply in ${c.course}`
            : `New topic in ${c.course}: ${snippet(input.title ?? '')}`,
          body: snippet(input.body),
          link: `/discussions/${channelId}`,
          campusId: c.campus_id,
        },
      );
      return { id };
    });
  }

  private async postOf(tx: Tx, a: Actor, w: Who, postId: string) {
    const [p] = (
      await tx.execute<{
        id: string;
        channel_id: string;
        parent_id: string | null;
        author: string;
        accepted: boolean;
      }>(
        sql`select id, channel_id, parent_id, author_user_id as author, accepted from discussion_posts where id = ${postId}`,
      )
    ).rows;
    if (!p) throw new AppError('RESOURCE_NOT_FOUND');
    await this.channelOf(tx, a, w, p.channel_id);
    return p;
  }

  /** The author may remove their own post; the course's teacher or an administrator may remove any. */
  remove(a: Actor, w: Who, postId: string) {
    return this.tenant(a, async (tx) => {
      const p = await this.postOf(tx, a, w, postId);
      if (p.author !== a.userId && w.student) throw new AppError('RESOURCE_NOT_FOUND');
      const ids = (
        await tx.execute<{ id: string }>(
          sql`select id from discussion_posts where id = ${postId} or parent_id = ${postId}`,
        )
      ).rows.map((r) => r.id);
      const list = inList(ids);
      await tx.execute(sql`delete from discussion_reactions where post_id in (${list})`);
      await tx.execute(sql`delete from discussion_posts where parent_id = ${postId}`);
      await tx.execute(sql`delete from discussion_posts where id = ${postId}`);
      if (p.author !== a.userId)
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'discussion.post_removed',
          entityType: 'discussion_post',
          entityId: postId,
        });
    });
  }

  /** Adds the reaction, or takes it back if it was already given. */
  react(a: Actor, w: Who, postId: string, kind: 'like' | 'helpful') {
    return this.tenant(a, async (tx) => {
      const p = await this.postOf(tx, a, w, postId);
      const del = await tx.execute(
        sql`delete from discussion_reactions where post_id = ${postId} and user_id = ${a.userId} and kind = ${kind} returning 1`,
      );
      if (!del.rows.length) {
        await tx.execute(sql`
          insert into discussion_reactions (institution_id, campus_id, post_id, user_id, kind)
          select ${a.institutionId}, campus_id, id, ${a.userId}, ${kind} from discussion_posts where id = ${p.id}`);
      }
      return { reacted: !del.rows.length };
    });
  }

  /** Marks a reply as the answer (one per topic); the topic's author or a teacher may, and may undo it. */
  accept(a: Actor, w: Who, postId: string) {
    return this.tenant(a, async (tx) => {
      const p = await this.postOf(tx, a, w, postId);
      if (!p.parent_id) throw invalid('postId', 'only a reply can be the answer');
      const [top] = (
        await tx.execute<{ author: string }>(
          sql`select author_user_id as author from discussion_posts where id = ${p.parent_id}`,
        )
      ).rows;
      if (w.student && top?.author !== a.userId) throw new AppError('RESOURCE_NOT_FOUND');
      await tx.execute(
        sql`update discussion_posts set accepted = false where parent_id = ${p.parent_id}`,
      );
      if (!p.accepted)
        await tx.execute(sql`update discussion_posts set accepted = true where id = ${postId}`);
      return { accepted: !p.accepted };
    });
  }

  markRead(a: Actor, w: Who, channelId: string) {
    return this.tenant(a, async (tx) => {
      const c = await this.channelOf(tx, a, w, channelId);
      await tx.execute(sql`
        insert into channel_reads (institution_id, campus_id, channel_id, user_id, last_read_at)
        values (${a.institutionId}, ${c.campus_id}, ${channelId}, ${a.userId}, now())
        on conflict (channel_id, user_id) do update set last_read_at = now()`);
    });
  }
}
