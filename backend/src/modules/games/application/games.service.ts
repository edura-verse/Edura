import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { assertCourse, type Scope } from '../../courses/application/courses.service.js';
import {
  award,
  evaluateBadges,
  recordSkill,
  touchActivity,
  type Who,
} from '../../learning/application/events.js';
import { POINTS } from '../../learning/application/rules.js';
import { readCourseFile } from './read.js';
import {
  buildRounds,
  GAMES,
  type GameId,
  gamesFor,
  isGame,
  MAX_RETRIES,
  mark,
  PASS,
  quizRounds,
  type Round,
  retryOf,
  type Stored,
  viewOf,
} from './rounds.js';
import { extract, type Item } from './rules.js';

const QUIZ = 'quiz_final';
/**
 * SQL: course `c` has Play & Learn. A campus that picked no class names has it for every class;
 * otherwise only courses whose class has one of the picked names (any section, any year).
 */
const enabled = (c: string) =>
  sql.raw(`(not exists (select 1 from game_class_names g where g.campus_id = ${c}.campus_id)
    or exists (select 1 from classes cl join game_class_names g on g.campus_id = cl.campus_id and lower(g.name) = lower(cl.name)
      where cl.id = ${c}.class_id))`);
const line = z.string().trim().min(1).max(300);
/** What a teacher may type for an item; the same shapes the rules produce. */
export const itemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pair'),
    term: line,
    meaning: line,
    link: z.enum(['means', 'is', 'are', 'with']).default('with'),
    termLabel: z.string().trim().min(1).max(60).optional(),
    meaningLabel: z.string().trim().min(1).max(60).optional(),
  }),
  z.object({
    kind: z.literal('gap'),
    before: z.string().max(300),
    answer: z.string().trim().min(1).max(60),
    after: z.string().max(300),
  }),
  z.object({
    kind: z.literal('group'),
    name: z.string().trim().min(1).max(100),
    members: z.array(z.string().trim().min(1).max(100)).min(1).max(12),
  }),
  z.object({
    kind: z.literal('sequence'),
    name: z.string().trim().min(1).max(100),
    steps: z.array(z.string().trim().min(1).max(200)).min(3).max(8),
  }),
  z.object({
    kind: z.literal('word'),
    word: z
      .string()
      .trim()
      .regex(/^\p{L}{2,20}$/u, 'one word, letters only'),
    hint: z.string().trim().min(1).max(300).nullable().default(null),
  }),
]);
const stars = (percent: number) =>
  percent >= 100 ? 3 : percent >= PASS ? 2 : percent >= 50 ? 1 : 0;

interface Result {
  earned: number;
  possible: number;
  solution: unknown;
  answer: unknown;
}
type PlayRow = {
  id: string;
  topic_id: string;
  level_id: string | null;
  game: string;
  rounds: Round[];
  results: (Result | null)[];
  score: number | null;
  total: number | null;
  percent: number | null;
  per_level: { levelId: string; title: string; percent: number }[] | null;
  completed: boolean;
};
interface LevelData {
  id: string;
  title: string;
  items: Stored[];
  games: GameId[];
}

/** Play & Learn: teachers turn a course file into games; students play level by level. */
@Injectable()
export class GamesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  private async isEnabled(tx: Tx, courseId: string): Promise<boolean> {
    const [r] = (
      await tx.execute<{ ok: boolean }>(
        sql`select ${enabled('c')} as ok from courses c where c.id = ${courseId}`,
      )
    ).rows;
    return r?.ok ?? false;
  }
  private async assertEnabled(tx: Tx, courseId: string) {
    if (!(await this.isEnabled(tx, courseId))) throw new AppError('GAMES_CLASS_NOT_ENABLED');
  }

  /** A topic's live levels and items, and the games each level supports. */
  private async topicData(
    tx: Tx,
    topicId: string,
  ): Promise<{ levels: LevelData[]; all: Stored[] }> {
    const levels = (
      await tx.execute<{ id: string; title: string }>(
        sql`select id, title from game_levels where topic_id = ${topicId} and not archived order by position, id`,
      )
    ).rows;
    const rows = (
      await tx.execute<{ id: string; level_id: string; kind: Item['kind']; body: object }>(sql`
        select i.id, i.level_id, i.kind, i.body from game_items i join game_levels l on l.id = i.level_id
        where l.topic_id = ${topicId} and not l.archived and not i.archived order by i.position, i.id`)
    ).rows;
    const all: Stored[] = rows.map((r) => ({
      id: r.id,
      levelId: r.level_id,
      item: { ...r.body, kind: r.kind } as Item,
    }));
    return {
      all,
      levels: levels.map((l) => {
        const items = all.filter((s) => s.levelId === l.id);
        return { id: l.id, title: l.title, items, games: gamesFor(items, all) };
      }),
    };
  }

  // ── Teacher ────────────────────────────────────────────────────────────

  private async teacherTopic(tx: Tx, s: Scope, topicId: string) {
    const [t] = (
      await tx.execute<{ id: string; course_id: string; campus_id: string; status: string }>(
        sql`select id, course_id, campus_id, status from game_topics where id = ${topicId}`,
      )
    ).rows;
    if (!t) throw new AppError('RESOURCE_NOT_FOUND');
    await assertCourse(tx, s, t.course_id);
    return t;
  }
  private async teacherLevel(tx: Tx, s: Scope, levelId: string) {
    const [l] = (
      await tx.execute<{ id: string; topic_id: string; campus_id: string }>(
        sql`select id, topic_id, campus_id from game_levels where id = ${levelId}`,
      )
    ).rows;
    if (!l) throw new AppError('RESOURCE_NOT_FOUND');
    await this.teacherTopic(tx, s, l.topic_id);
    return l;
  }

  /**
   * Reads the course file and saves what it found as draft topics. The file itself is not kept.
   * Access is checked before the (slow) reading, so nobody can make the server read files for a
   * course they cannot change.
   */
  async upload(s: Scope, courseId: string, name: string, bytes: Uint8Array) {
    await this.tenant(s, async (tx) => {
      await assertCourse(tx, s, courseId);
      await this.assertEnabled(tx, courseId);
    });
    const found = extract(await readCourseFile(bytes, name));
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, courseId);
      const [c] = (
        await tx.execute<{ campus_id: string; next: number }>(sql`
          select c.campus_id, coalesce((select max(position) + 1 from game_topics where course_id = c.id), 0)::int as next
          from courses c where c.id = ${courseId}`)
      ).rows;
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      let items = 0;
      for (const [ti, t] of found.entries()) {
        const [topic] = (
          await tx.execute<{ id: string }>(sql`
            insert into game_topics (institution_id, campus_id, course_id, title, position, source_name, created_by)
            values (${s.institutionId}, ${c.campus_id}, ${courseId}, ${t.title}, ${c.next + ti}, ${name.slice(0, 200)}, ${s.userId}) returning id`)
        ).rows;
        for (const [li, l] of t.levels.entries()) {
          const [level] = (
            await tx.execute<{ id: string }>(sql`
              insert into game_levels (institution_id, campus_id, topic_id, title, position)
              values (${s.institutionId}, ${c.campus_id}, ${topic?.id}, ${l.title}, ${li}) returning id`)
          ).rows;
          for (const [ii, f] of l.items.entries()) {
            const { kind, ...body } = f.item;
            await tx.execute(sql`
              insert into game_items (institution_id, campus_id, level_id, kind, body, source_text, position)
              values (${s.institutionId}, ${c.campus_id}, ${level?.id}, ${kind}, ${JSON.stringify(body)}::jsonb, ${f.source.slice(0, 1000)}, ${ii})`);
            items++;
          }
        }
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'games.file_read',
        entityType: 'course',
        entityId: courseId,
        meta: { topics: found.length, items },
      });
      return {
        topics: found.length,
        levels: found.reduce((n, t) => n + t.levels.length, 0),
        items,
      };
    });
  }

  /** Every topic of a course (not archived), with levels, items and the games each level supports. */
  outline(s: Scope, courseId: string) {
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, courseId);
      const topics = (
        await tx.execute<{
          id: string;
          title: string;
          status: string;
          source_name: string | null;
        }>(sql`
          select id, title, status, source_name from game_topics
          where course_id = ${courseId} and status <> 'archived' order by position, created_at`)
      ).rows;
      const out = [];
      for (const t of topics) {
        const data = await this.topicData(tx, t.id);
        const extra = new Map(
          (
            await tx.execute<{ id: string; source_text: string | null; origin: string }>(sql`
              select i.id, i.source_text, i.origin from game_items i join game_levels l on l.id = i.level_id
              where l.topic_id = ${t.id} and not i.archived`)
          ).rows.map((r) => [r.id, r]),
        );
        out.push({
          id: t.id,
          title: t.title,
          status: t.status,
          sourceName: t.source_name,
          levels: data.levels.map((l) => ({
            id: l.id,
            title: l.title,
            games: l.games,
            items: l.items.map((i) => ({
              id: i.id,
              item: i.item,
              source: extra.get(i.id)?.source_text ?? null,
              origin: extra.get(i.id)?.origin ?? 'extracted',
            })),
          })),
        });
      }
      return { games: GAMES, enabled: await this.isEnabled(tx, courseId), topics: out };
    });
  }

  createTopic(s: Scope, courseId: string, title: string) {
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, courseId);
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into game_topics (institution_id, campus_id, course_id, title, position, created_by)
          select ${s.institutionId}, c.campus_id, c.id, ${title},
            coalesce((select max(position) + 1 from game_topics where course_id = c.id), 0), ${s.userId}
          from courses c where c.id = ${courseId} returning id`)
      ).rows;
      return { id: r?.id as string };
    });
  }

  /** Renames, publishes / unpublishes / archives, or moves a topic to a place in the list. */
  patchTopic(
    s: Scope,
    id: string,
    p: { title?: string; status?: 'draft' | 'published' | 'archived'; position?: number },
  ) {
    return this.tenant(s, async (tx) => {
      const t = await this.teacherTopic(tx, s, id);
      if (p.status === 'published') {
        await this.assertEnabled(tx, t.course_id);
        const data = await this.topicData(tx, id);
        if (!data.levels.some((l) => l.games.length > 0))
          throw invalid('status', 'add enough questions for at least one game first');
      }
      if (p.title !== undefined)
        await tx.execute(sql`update game_topics set title = ${p.title} where id = ${id}`);
      if (p.status !== undefined)
        await tx.execute(sql`update game_topics set status = ${p.status} where id = ${id}`);
      if (p.position !== undefined)
        await this.reorder(tx, 'game_topics', 'course_id', t.course_id, id, p.position);
      if (p.status === 'published' && t.status !== 'published')
        await recordAudit(tx, {
          institutionId: s.institutionId,
          actorUserId: s.userId,
          action: 'games.topic_published',
          entityType: 'game_topic',
          entityId: id,
        });
      return { ok: true };
    });
  }

  /** Puts one row at `position` among its siblings and renumbers the rest. */
  private async reorder(
    tx: Tx,
    table: 'game_topics' | 'game_levels',
    parentCol: 'course_id' | 'topic_id',
    parentId: string,
    id: string,
    position: number,
  ) {
    const live = table === 'game_topics' ? sql`status <> 'archived'` : sql`not archived`;
    const ids = (
      await tx.execute<{ id: string }>(
        sql`select id from ${sql.raw(table)} where ${sql.raw(parentCol)} = ${parentId} and ${live} order by position, id`,
      )
    ).rows
      .map((r) => r.id)
      .filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(position, ids.length)), 0, id);
    for (const [i, x] of ids.entries())
      await tx.execute(sql`update ${sql.raw(table)} set position = ${i} where id = ${x}`);
  }

  createLevel(s: Scope, topicId: string, title: string) {
    return this.tenant(s, async (tx) => {
      const t = await this.teacherTopic(tx, s, topicId);
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into game_levels (institution_id, campus_id, topic_id, title, position)
          values (${s.institutionId}, ${t.campus_id}, ${topicId}, ${title},
            coalesce((select max(position) + 1 from game_levels where topic_id = ${topicId}), 0)) returning id`)
      ).rows;
      return { id: r?.id as string };
    });
  }

  /** Renames, moves (within or to another topic of the same course) or archives a level. */
  patchLevel(
    s: Scope,
    id: string,
    p: { title?: string; topicId?: string; position?: number; archived?: boolean },
  ) {
    return this.tenant(s, async (tx) => {
      const l = await this.teacherLevel(tx, s, id);
      let topicId = l.topic_id;
      if (p.topicId && p.topicId !== l.topic_id) {
        const from = await this.teacherTopic(tx, s, l.topic_id);
        const to = await this.teacherTopic(tx, s, p.topicId);
        if (from.course_id !== to.course_id)
          throw invalid('topicId', 'choose a topic of the same course');
        await tx.execute(
          sql`update game_levels set topic_id = ${p.topicId}, position = 1000000 where id = ${id}`,
        );
        topicId = p.topicId;
      }
      if (p.title !== undefined)
        await tx.execute(sql`update game_levels set title = ${p.title} where id = ${id}`);
      if (p.archived !== undefined)
        await tx.execute(sql`update game_levels set archived = ${p.archived} where id = ${id}`);
      if (p.position !== undefined || topicId !== l.topic_id)
        await this.reorder(tx, 'game_levels', 'topic_id', topicId, id, p.position ?? 1000000);
      return { ok: true };
    });
  }

  /** Moves every item of a level into another level of the same topic, then archives it. */
  mergeLevel(s: Scope, id: string, intoId: string) {
    return this.tenant(s, async (tx) => {
      const a = await this.teacherLevel(tx, s, id);
      const b = await this.teacherLevel(tx, s, intoId);
      if (a.topic_id !== b.topic_id || a.id === b.id)
        throw invalid('intoLevelId', 'choose another level of the same topic');
      await tx.execute(
        sql`update game_items set level_id = ${intoId}, position = position + 10000 where level_id = ${id}`,
      );
      await tx.execute(sql`update game_levels set archived = true where id = ${id}`);
      return { ok: true };
    });
  }

  addItem(s: Scope, levelId: string, item: Item) {
    return this.tenant(s, async (tx) => {
      const l = await this.teacherLevel(tx, s, levelId);
      const { kind, ...body } = item;
      const [r] = (
        await tx.execute<{ id: string }>(sql`
          insert into game_items (institution_id, campus_id, level_id, kind, body, origin, position)
          values (${s.institutionId}, ${l.campus_id}, ${levelId}, ${kind}, ${JSON.stringify(body)}::jsonb, 'manual',
            coalesce((select max(position) + 1 from game_items where level_id = ${levelId}), 0)) returning id`)
      ).rows;
      return { id: r?.id as string };
    });
  }

  /** Edits an item, moves it to another level of the same topic, or archives it. */
  patchItem(s: Scope, id: string, p: { item?: Item; levelId?: string; archived?: boolean }) {
    return this.tenant(s, async (tx) => {
      const [it] = (
        await tx.execute<{ level_id: string }>(
          sql`select level_id from game_items where id = ${id}`,
        )
      ).rows;
      if (!it) throw new AppError('RESOURCE_NOT_FOUND');
      const from = await this.teacherLevel(tx, s, it.level_id);
      if (p.levelId && p.levelId !== it.level_id) {
        const to = await this.teacherLevel(tx, s, p.levelId);
        if (to.topic_id !== from.topic_id)
          throw invalid('levelId', 'choose a level of the same topic');
        await tx.execute(sql`update game_items set level_id = ${p.levelId} where id = ${id}`);
      }
      if (p.item) {
        const { kind, ...body } = p.item;
        await tx.execute(
          sql`update game_items set kind = ${kind}, body = ${JSON.stringify(body)}::jsonb where id = ${id}`,
        );
      }
      if (p.archived !== undefined)
        await tx.execute(sql`update game_items set archived = ${p.archived} where id = ${id}`);
      return { ok: true };
    });
  }

  /** How each student of the course is doing on a topic. */
  progress(s: Scope, topicId: string) {
    return this.tenant(s, async (tx) => {
      const t = await this.teacherTopic(tx, s, topicId);
      const data = await this.topicData(tx, topicId);
      const playable = data.levels.filter((l) => l.games.length > 0);
      const ids = playable.map((l) => l.id);
      const rows = (
        await tx.execute<{
          id: string;
          name: string;
          cleared: number;
          weak: string[] | null;
          attempts: number;
          best: number | null;
          latest: number | null;
        }>(sql`
          select e.student_user_id as id, u.display_name as name,
            (select count(*)::int from game_level_progress p where p.student_user_id = e.student_user_id
               and p.cleared_at is not null and p.level_id in (${inList(ids)})) as cleared,
            (select array_agg(l.title order by l.position) from game_level_progress p join game_levels l on l.id = p.level_id
               where p.student_user_id = e.student_user_id and p.needs_practice and p.level_id in (${inList(ids)})) as weak,
            (select count(*)::int from game_plays g where g.student_user_id = e.student_user_id and g.topic_id = ${topicId}
               and g.game = ${QUIZ} and g.completed_at is not null) as attempts,
            (select max(percent) from game_plays g where g.student_user_id = e.student_user_id and g.topic_id = ${topicId}
               and g.game = ${QUIZ}) as best,
            (select percent from game_plays g where g.student_user_id = e.student_user_id and g.topic_id = ${topicId}
               and g.game = ${QUIZ} and g.completed_at is not null order by g.completed_at desc limit 1) as latest
          from enrollments e join users u on u.id = e.student_user_id
          where e.course_id = ${t.course_id} order by u.display_name`)
      ).rows;
      return {
        levels: playable.length,
        students: rows.map((r) => ({
          userId: r.id,
          name: r.name,
          cleared: r.cleared,
          weak: r.weak ?? [],
          quizAttempts: r.attempts,
          bestPercent: r.best,
          latestPercent: r.latest,
          mastered: (r.best ?? 0) >= PASS,
        })),
      };
    });
  }

  // ── Super admin: which classes have Play & Learn ───────────────────────

  private campusOf(s: Actor): string {
    const c = 'campusId' in s.campus ? s.campus.campusId : undefined;
    if (!c) throw new AppError('CAMPUS_NOT_SELECTED');
    return c;
  }

  /** The campus's class names (every year and section) and the ones picked. None picked = all. */
  classes(s: Actor) {
    return this.tenant(s, async (tx) => {
      const campus = this.campusOf(s);
      const names = (
        await tx.execute<{ name: string }>(
          sql`select distinct name from classes where campus_id = ${campus} order by name`,
        )
      ).rows.map((r) => r.name);
      const chosen = (
        await tx.execute<{ name: string }>(
          sql`select name from game_class_names where campus_id = ${campus} order by name`,
        )
      ).rows.map((r) => r.name);
      return { names, chosen };
    });
  }

  setClasses(s: Actor, names: string[]) {
    return this.tenant(s, async (tx) => {
      const campus = this.campusOf(s);
      const known = new Set(
        (
          await tx.execute<{ name: string }>(
            sql`select distinct name from classes where campus_id = ${campus}`,
          )
        ).rows.map((r) => r.name),
      );
      const wanted = [...new Set(names)];
      const unknown = wanted.filter((n) => !known.has(n));
      if (unknown.length) throw invalid('names', `not a class here: ${unknown.join(', ')}`);
      await tx.execute(sql`delete from game_class_names where campus_id = ${campus}`);
      for (const n of wanted)
        await tx.execute(
          sql`insert into game_class_names (institution_id, campus_id, name) values (${s.institutionId}, ${campus}, ${n})`,
        );
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'games.classes_set',
        entityType: 'campus',
        entityId: campus,
        meta: { classes: wanted },
      });
      return { chosen: wanted.sort() };
    });
  }

  // ── Student ────────────────────────────────────────────────────────────

  private async whoIs(tx: Tx, a: Actor): Promise<Who> {
    const [s] = (
      await tx.execute<{ campus_id: string }>(
        sql`select campus_id from students where user_id = ${a.userId}`,
      )
    ).rows;
    if (!s) throw new AppError('RESOURCE_NOT_FOUND');
    return { institutionId: a.institutionId, campusId: s.campus_id, studentUserId: a.userId };
  }

  /** A published topic of a course this student is in; anything else is "not found". */
  private async studentTopic(tx: Tx, a: Actor, topicId: string) {
    const [t] = (
      await tx.execute<{ id: string; title: string; course_id: string; course: string }>(sql`
        select t.id, t.title, t.course_id, c.name as course from game_topics t join courses c on c.id = t.course_id
        where t.id = ${topicId} and t.status = 'published' and ${enabled('c')}
          and exists (select 1 from enrollments e where e.course_id = t.course_id and e.student_user_id = ${a.userId})`)
    ).rows;
    if (!t) throw new AppError('RESOURCE_NOT_FOUND');
    return t;
  }

  /** The level map: playable levels in order, which are open, stars, and the quiz's state. */
  private async map(tx: Tx, a: Actor, topicId: string) {
    const data = await this.topicData(tx, topicId);
    const playable = data.levels.filter((l) => l.games.length > 0);
    const prog = new Map(
      (
        await tx.execute<{
          level_id: string;
          best_percent: number;
          cleared: boolean;
          needs_practice: boolean;
        }>(sql`
          select level_id, best_percent, cleared_at is not null as cleared, needs_practice from game_level_progress
          where student_user_id = ${a.userId} and level_id in (${inList(playable.map((l) => l.id))})`)
      ).rows.map((r) => [r.level_id, r]),
    );
    let open = true;
    const levels = playable.map((l) => {
      const p = prog.get(l.id);
      const row = {
        id: l.id,
        title: l.title,
        games: l.games,
        best: p?.best_percent ?? 0,
        stars: stars(p?.best_percent ?? 0),
        cleared: p?.cleared ?? false,
        needsPractice: p?.needs_practice ?? false,
        locked: !open,
      };
      open = row.cleared;
      return row;
    });
    const [q] = (
      await tx.execute<{ attempts: number; best: number | null; last: number | null }>(sql`
        select count(*) filter (where completed_at is not null)::int as attempts, max(percent) as best,
          (array_agg(percent order by completed_at desc) filter (where completed_at is not null))[1] as last
        from game_plays where student_user_id = ${a.userId} and topic_id = ${topicId} and game = ${QUIZ}`)
    ).rows;
    const ready = levels.length > 0 && levels.every((l) => l.cleared && !l.needsPractice);
    return {
      data,
      playable,
      levels,
      quiz: {
        open: ready,
        attempts: q?.attempts ?? 0,
        best: q?.best ?? null,
        last: q?.last ?? null,
        mastered: (q?.best ?? 0) >= PASS,
      },
    };
  }

  /** My courses that have games to play. */
  courses(a: Actor) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{ id: string; name: string; topics: number }>(sql`
        select c.id, c.name, count(t.id)::int as topics from enrollments e join courses c on c.id = e.course_id
        join game_topics t on t.course_id = c.id and t.status = 'published'
        where e.student_user_id = ${a.userId} and ${enabled('c')} group by c.id, c.name order by c.name`);
      return r.rows;
    });
  }

  /** The published topics of one of my courses, with how far I have got in each. */
  topics(a: Actor, courseId: string) {
    return this.tenant(a, async (tx) => {
      const [c] = (
        await tx.execute<{ name: string }>(sql`
          select c.name from courses c where c.id = ${courseId} and ${enabled('c')}
            and exists (select 1 from enrollments e where e.course_id = c.id and e.student_user_id = ${a.userId})`)
      ).rows;
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      const ts = (
        await tx.execute<{ id: string; title: string }>(sql`
          select id, title from game_topics where course_id = ${courseId} and status = 'published' order by position, created_at`)
      ).rows;
      const topics = [];
      for (const t of ts) {
        const m = await this.map(tx, a, t.id);
        if (!m.levels.length) continue;
        topics.push({
          id: t.id,
          title: t.title,
          levels: m.levels.length,
          cleared: m.levels.filter((l) => l.cleared).length,
          needsPractice: m.levels.some((l) => l.needsPractice),
          mastered: m.quiz.mastered,
        });
      }
      return { course: { id: courseId, name: c.name }, topics };
    });
  }

  topic(a: Actor, topicId: string) {
    return this.tenant(a, async (tx) => {
      const t = await this.studentTopic(tx, a, topicId);
      const m = await this.map(tx, a, topicId);
      return {
        topic: { id: t.id, title: t.title, courseId: t.course_id, course: t.course },
        games: GAMES,
        levels: m.levels,
        quiz: m.quiz,
      };
    });
  }

  private async insertPlay(
    tx: Tx,
    who: Who,
    topicId: string,
    levelId: string | null,
    game: string,
    seed: number,
    rounds: Round[],
  ) {
    const [r] = (
      await tx.execute<{ id: string }>(sql`
        insert into game_plays (institution_id, campus_id, student_user_id, topic_id, level_id, game, seed, rounds)
        values (${who.institutionId}, ${who.campusId}, ${who.studentUserId}, ${topicId}, ${levelId}, ${game}, ${seed}, ${JSON.stringify(rounds)}::jsonb)
        returning id`)
    ).rows;
    return r?.id as string;
  }

  /** Starts a game on an open level, or carries on with the unfinished one. */
  start(a: Actor, levelId: string, game: string) {
    return this.tenant(a, async (tx) => {
      if (!isGame(game)) throw invalid('game', 'choose one of the games');
      const [l] = (
        await tx.execute<{ topic_id: string }>(
          sql`select topic_id from game_levels where id = ${levelId} and not archived`,
        )
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      await this.studentTopic(tx, a, l.topic_id);
      return this.startLevel(tx, a, await this.map(tx, a, l.topic_id), l.topic_id, levelId, game);
    });
  }

  private async startLevel(
    tx: Tx,
    a: Actor,
    m: Awaited<ReturnType<GamesService['map']>>,
    topicId: string,
    levelId: string,
    game: GameId,
  ) {
    const level = m.levels.find((x) => x.id === levelId);
    if (!level || level.locked) throw new AppError('GAMES_LOCKED');
    if (!level.games.includes(game)) throw new AppError('GAMES_NOT_PLAYABLE');
    const [open] = (
      await tx.execute<{ id: string }>(sql`
        select id from game_plays where student_user_id = ${a.userId} and level_id = ${levelId} and game = ${game}
          and completed_at is null order by started_at desc limit 1`)
    ).rows;
    if (open) return { id: open.id };
    const seed = randomInt(1, 2_147_483_647);
    const items = m.data.levels.find((x) => x.id === levelId)?.items ?? [];
    const rounds = buildRounds(game, items, m.data.all, seed);
    if (!rounds.length) throw new AppError('GAMES_NOT_PLAYABLE');
    const who = await this.whoIs(tx, a);
    return { id: await this.insertPlay(tx, who, topicId, levelId, game, seed, rounds) };
  }

  /** Starts the topic quiz once every level is cleared (or carries on with the open one). */
  startQuiz(a: Actor, topicId: string) {
    return this.tenant(a, async (tx) => {
      await this.studentTopic(tx, a, topicId);
      return this.startQuizIn(tx, a, await this.map(tx, a, topicId), topicId);
    });
  }

  private async startQuizIn(
    tx: Tx,
    a: Actor,
    m: Awaited<ReturnType<GamesService['map']>>,
    topicId: string,
  ) {
    if (!m.quiz.open) throw new AppError('GAMES_LOCKED');
    const [open] = (
      await tx.execute<{ id: string }>(sql`
        select id from game_plays where student_user_id = ${a.userId} and topic_id = ${topicId} and game = ${QUIZ}
          and completed_at is null order by started_at desc limit 1`)
    ).rows;
    if (open) return { id: open.id };
    const seed = randomInt(1, 2_147_483_647);
    const rounds = quizRounds(
      m.playable.map((l) => l.items),
      m.data.all,
      seed,
    );
    if (!rounds.length) throw new AppError('GAMES_NOT_PLAYABLE');
    const who = await this.whoIs(tx, a);
    return { id: await this.insertPlay(tx, who, topicId, null, QUIZ, seed, rounds) };
  }

  /**
   * Keep going: starts (or carries on with) whatever the topic needs next, so a student is never
   * left at a dead end. The first open level not yet cleared, or sent back by the quiz, gets a
   * game, a different one from last time there; once every level is cleared, the quiz. A mastered
   * topic is done.
   */
  next(a: Actor, topicId: string) {
    return this.tenant(a, async (tx): Promise<{ id: string } | { done: true }> => {
      await this.studentTopic(tx, a, topicId);
      const m = await this.map(tx, a, topicId);
      if (m.quiz.mastered) return { done: true };
      const level = m.levels.find((l) => !l.locked && (!l.cleared || l.needsPractice));
      if (!level) return m.quiz.open ? this.startQuizIn(tx, a, m, topicId) : { done: true };
      const [last] = (
        await tx.execute<{ game: string; open: boolean }>(sql`
          select game, completed_at is null as open from game_plays
          where student_user_id = ${a.userId} and level_id = ${level.id}
          order by completed_at is null desc, started_at desc limit 1`)
      ).rows;
      const games = level.games;
      const at = last ? games.indexOf(last.game as GameId) : -1;
      const game = last?.open && at >= 0 ? games[at] : games[(at + 1) % games.length];
      return this.startLevel(tx, a, m, topicId, level.id, game as GameId);
    });
  }

  private async own(tx: Tx, a: Actor, id: string, lock = false): Promise<PlayRow> {
    const [p] = (
      await tx.execute<PlayRow>(sql`
        select id, topic_id, level_id, game, rounds, results, score, total, percent, per_level, completed_at is not null as completed
        from game_plays where id = ${id} and student_user_id = ${a.userId} ${lock ? sql`for update` : sql``}`)
    ).rows;
    if (!p) throw new AppError('RESOURCE_NOT_FOUND');
    return p;
  }

  /** The rounds without answers; results so far (a quiz hides right and wrong until the end). */
  private view(p: PlayRow) {
    const quiz = p.game === QUIZ;
    const done = p.completed;
    return {
      id: p.id,
      game: p.game,
      topicId: p.topic_id,
      levelId: p.level_id,
      completed: done,
      rounds: p.rounds.map((r, i) => {
        const res = p.results[i] ?? null;
        return {
          ...viewOf(r),
          ...(r.retry ? { retry: true } : {}),
          answered: res !== null,
          ...(res && (!quiz || done)
            ? {
                earned: res.earned,
                possible: res.possible,
                solution: res.solution,
                answer: res.answer,
              }
            : {}),
        };
      }),
      ...(done ? { summary: this.summary(p) } : {}),
    };
  }

  private summary(p: PlayRow) {
    const percent = p.percent ?? 0;
    if (p.game !== QUIZ)
      return {
        score: p.score,
        total: p.total,
        percent,
        stars: stars(percent),
        cleared: percent >= PASS,
      };
    const weak = (p.per_level ?? []).filter((l) => l.percent < PASS);
    return {
      score: p.score,
      total: p.total,
      percent,
      passed: percent >= PASS,
      perLevel: p.per_level ?? [],
      weak: weak.map((l) => ({ levelId: l.levelId, title: l.title })),
    };
  }

  play(a: Actor, id: string) {
    return this.tenant(a, async (tx) => this.view(await this.own(tx, a, id)));
  }

  /**
   * Marks one round. A game round shows right or wrong at once; quiz rounds are only shown at
   * the end. When the last round is in, the play is finished: level progress, the 75% loop,
   * skill records and (for a passed quiz) points.
   */
  answer(a: Actor, id: string, index: number, answer: unknown) {
    return this.tenant(a, async (tx) => {
      const p = await this.own(tx, a, id, true);
      if (p.completed) throw new AppError('GAMES_ROUND_ANSWERED');
      const round = p.rounds[index];
      if (!round) throw invalid('round', 'no such round');
      const results = [...p.results];
      while (results.length < p.rounds.length) results.push(null);
      if (results[index]) throw new AppError('GAMES_ROUND_ANSWERED');
      const m = mark(round, answer);
      results[index] = { ...m, answer };
      const quiz = p.game === QUIZ;
      // A game does not end on a mistake: the round comes back, shuffled, after the others.
      const repeats = p.rounds.filter((r) => r.retry).length;
      const again =
        !quiz && m.earned < m.possible && repeats < MAX_RETRIES
          ? retryOf(round, randomInt(1, 2_147_483_647))
          : null;
      const rounds = again ? [...p.rounds, again] : p.rounds;
      if (again) results.push(null);
      await tx.execute(
        sql`update game_plays set results = ${JSON.stringify(results)}::jsonb, rounds = ${JSON.stringify(rounds)}::jsonb where id = ${id}`,
      );
      const reply = quiz
        ? { recorded: true as const }
        : {
            earned: m.earned,
            possible: m.possible,
            solution: m.solution,
            ...(again ? { more: { ...viewOf(again), retry: true, answered: false } } : {}),
          };
      if (results.some((r) => r === null)) return reply;
      const done = await this.finish(tx, a, { ...p, rounds, results });
      return { ...reply, finished: done };
    });
  }

  private async finish(tx: Tx, a: Actor, p: PlayRow) {
    const results = p.results as Result[];
    // Stars and the 75% count each round's first try; repeats are practice.
    const first = results.filter((_, i) => !p.rounds[i]?.retry);
    const score = first.reduce((n, r) => n + r.earned, 0);
    const total = first.reduce((n, r) => n + r.possible, 0);
    const percent = total ? Math.round((100 * score) / total) : 0;
    const who = await this.whoIs(tx, a);
    const [t] = (
      await tx.execute<{ course_id: string }>(
        sql`select course_id from game_topics where id = ${p.topic_id}`,
      )
    ).rows;
    const courseId = t?.course_id ?? null;
    const titles = new Map(
      (
        await tx.execute<{ id: string; title: string }>(
          sql`select id, title from game_levels where topic_id = ${p.topic_id}`,
        )
      ).rows.map((r) => [r.id, r.title]),
    );
    for (const [i, r] of p.rounds.entries()) {
      if (r.retry) continue;
      const res = results[i] as Result;
      await recordSkill(
        tx,
        who,
        `game: ${titles.get(r.levelId) ?? 'level'}`.slice(0, 200),
        courseId,
        res.possible ? res.earned / res.possible : 0,
      );
    }
    await touchActivity(tx, who);

    if (p.game !== QUIZ) {
      const cleared = percent >= PASS;
      await tx.execute(sql`
        insert into game_level_progress (institution_id, campus_id, student_user_id, level_id, best_percent, cleared_at, needs_practice)
        values (${who.institutionId}, ${who.campusId}, ${a.userId}, ${p.level_id}, ${percent}, ${cleared ? sql`now()` : sql`null`}, false)
        on conflict (student_user_id, level_id) do update set
          best_percent = greatest(game_level_progress.best_percent, excluded.best_percent),
          cleared_at = coalesce(game_level_progress.cleared_at, excluded.cleared_at),
          needs_practice = game_level_progress.needs_practice and not ${cleared}`);
      await tx.execute(
        sql`update game_plays set score = ${score}, total = ${total}, percent = ${percent}, completed_at = now() where id = ${p.id}`,
      );
      const m = await this.map(tx, a, p.topic_id);
      const at = m.levels.findIndex((l) => l.id === p.level_id);
      const next = cleared ? (m.levels[at + 1] ?? null) : null;
      return {
        ...this.summary({ ...p, score, total, percent, completed: true }),
        next: next ? { levelId: next.id, title: next.title } : null,
        quizOpen: m.quiz.open,
      };
    }

    // The topic quiz: a score per level; below 75% overall sends the student back to each level
    // that scored below 75%.
    const by = new Map<string, { earned: number; possible: number }>();
    p.rounds.forEach((r, i) => {
      const res = results[i] as Result;
      const x = by.get(r.levelId) ?? { earned: 0, possible: 0 };
      by.set(r.levelId, { earned: x.earned + res.earned, possible: x.possible + res.possible });
    });
    const perLevel = [...by.entries()].map(([levelId, x]) => ({
      levelId,
      title: titles.get(levelId) ?? '',
      percent: x.possible ? Math.round((100 * x.earned) / x.possible) : 0,
    }));
    const passed = percent >= PASS;
    if (!passed) {
      for (const l of perLevel.filter((x) => x.percent < PASS))
        await tx.execute(sql`
          update game_level_progress set needs_practice = true
          where student_user_id = ${a.userId} and level_id = ${l.levelId}`);
    }
    await tx.execute(sql`
      update game_plays set score = ${score}, total = ${total}, percent = ${percent},
        per_level = ${JSON.stringify(perLevel)}::jsonb, completed_at = now() where id = ${p.id}`);
    let points = 0;
    let badges: string[] = [];
    if (passed) {
      const given = await award(tx, who, {
        kind: 'game_topic',
        ref: p.topic_id,
        points: POINTS.gameTopicMastered,
        courseId,
      });
      points = given ? POINTS.gameTopicMastered : 0;
      badges = await evaluateBadges(tx, who);
    }
    const done = { ...p, score, total, percent, per_level: perLevel, completed: true };
    return { ...this.summary(done), points, badges, review: this.view(done).rounds };
  }
}
