import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { assertCourse, type Scope } from '../../courses/application/courses.service.js';
import { mediaKinds } from '../../files/application/files.service.js';
import { award, evaluateBadges, touchActivity } from '../../learning/application/events.js';
import { POINTS } from '../../learning/application/rules.js';

export type NodeKind = 'chapter' | 'section' | 'lesson';
export interface BlockInput {
  kind: 'text' | 'image' | 'audio' | 'pdf' | 'link' | 'quiz';
  body?: string | null;
  caption?: string | null;
  fileId?: string | null;
  assessmentId?: string | null;
}

/** What may sit under what: a chapter at the top, sections in chapters, lessons in either. */
const PARENT_KINDS: Record<NodeKind, NodeKind[] | null> = {
  chapter: null,
  section: ['chapter'],
  lesson: ['chapter', 'section'],
};

type NodeRow = {
  id: string;
  course_id: string;
  campus_id: string;
  parent_id: string | null;
  kind: NodeKind;
  title: string;
  description: string | null;
  position: number;
  status: string;
  skill: string | null;
  visible_from: string | null;
};
const NODE_COLS = sql`id, course_id, campus_id, parent_id, kind, title, description, position, status, skill, (to_json(visible_from)#>>'{}') as visible_from`;
const shape = (n: NodeRow) => ({
  id: n.id,
  parentId: n.parent_id,
  kind: n.kind,
  title: n.title,
  description: n.description,
  position: n.position,
  status: n.status,
  skill: n.skill,
  visibleFrom: n.visible_from,
});

/** Course outlines and lessons, for the teachers who build them and the students who work through them. */
@Injectable()
export class ContentService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** A node of a course this teacher may use; anyone else's is "not found". */
  private async node(tx: Tx, s: Scope, id: string): Promise<NodeRow> {
    const [n] = (
      await tx.execute<NodeRow>(sql`select ${NODE_COLS} from content_nodes where id = ${id}`)
    ).rows;
    if (!n) throw new AppError('RESOURCE_NOT_FOUND');
    await assertCourse(tx, s, n.course_id);
    return n;
  }

  private async campusOf(tx: Tx, courseId: string): Promise<string> {
    const [c] = (
      await tx.execute<{ campus_id: string }>(
        sql`select campus_id from courses where id = ${courseId}`,
      )
    ).rows;
    if (!c) throw new AppError('RESOURCE_NOT_FOUND');
    return c.campus_id;
  }

  // ── Teacher: outline ───────────────────────────────────────────────────

  tree(s: Scope, courseId: string) {
    return this.tenant(s, async (tx) => {
      const course = await assertCourse(tx, s, courseId);
      const [flag] = (
        await tx.execute<{ shared: boolean }>(
          sql`select library_shared as shared from courses where id = ${courseId}`,
        )
      ).rows;
      const nodes = (
        await tx.execute<NodeRow & { blocks: number }>(sql`
          select ${NODE_COLS}, (select count(*)::int from lesson_blocks b where b.node_id = n.id) as blocks
          from content_nodes n where course_id = ${courseId} order by position, created_at`)
      ).rows;
      return {
        course: { id: course.id, name: course.name, libraryShared: flag?.shared ?? false },
        nodes: nodes.map((n) => ({ ...shape(n), blocks: n.blocks })),
      };
    });
  }

  createNode(
    s: Scope,
    courseId: string,
    input: {
      kind: NodeKind;
      parentId?: string | null;
      title: string;
      description?: string | null;
      skill?: string | null;
    },
  ) {
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, courseId);
      const allowed = PARENT_KINDS[input.kind];
      if (!allowed && input.parentId) throw invalid('parentId', 'a chapter sits at the top');
      if (allowed) {
        const [p] = (
          await tx.execute<{ kind: NodeKind }>(
            sql`select kind from content_nodes where id = ${input.parentId ?? null} and course_id = ${courseId}`,
          )
        ).rows;
        if (!p || !allowed.includes(p.kind))
          throw invalid('parentId', `a ${input.kind} belongs in a ${allowed.join(' or ')}`);
      }
      const id = randomUUID();
      await tx.execute(sql`
        insert into content_nodes (institution_id, campus_id, id, course_id, parent_id, kind, title, description, skill, position)
        select ${s.institutionId}, c.campus_id, ${id}, c.id, ${input.parentId ?? null}, ${input.kind}, ${input.title.trim()}, ${input.description?.trim() || null}, ${input.skill?.trim() || null},
          (select coalesce(max(position), -1) + 1 from content_nodes where course_id = ${courseId} and parent_id is not distinct from ${input.parentId ?? null}::uuid)
        from courses c where c.id = ${courseId}`);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'content.node_created',
        entityType: 'content_node',
        entityId: id,
        meta: { kind: input.kind },
      });
      return { id };
    });
  }

  updateNode(
    s: Scope,
    id: string,
    input: {
      title?: string;
      description?: string | null;
      skill?: string | null;
      status?: 'draft' | 'published';
      visibleFrom?: string | null;
    },
  ) {
    return this.tenant(s, async (tx) => {
      await this.node(tx, s, id);
      await tx.execute(sql`
        update content_nodes set
          title = ${input.title?.trim() ?? sql`title`},
          description = ${input.description === undefined ? sql`description` : input.description?.trim() || null},
          status = ${input.status ?? sql`status`},
          skill = ${input.skill === undefined ? sql`skill` : input.skill?.trim() || null},
          visible_from = ${input.visibleFrom === undefined ? sql`visible_from` : input.visibleFrom}
        where id = ${id}`);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'content.node_updated',
        entityType: 'content_node',
        entityId: id,
        meta: { status: input.status },
      });
    });
  }

  /** Swaps a node with the neighbour above or below it, renumbering its siblings 0..n. */
  moveNode(s: Scope, id: string, direction: 'up' | 'down') {
    return this.tenant(s, async (tx) => {
      const n = await this.node(tx, s, id);
      const sibs = (
        await tx.execute<{ id: string }>(sql`
          select id from content_nodes where course_id = ${n.course_id} and parent_id is not distinct from ${n.parent_id}::uuid
          order by position, created_at`)
      ).rows.map((r) => r.id);
      const at = sibs.indexOf(id);
      const to = direction === 'up' ? at - 1 : at + 1;
      if (to >= 0 && to < sibs.length)
        [sibs[at], sibs[to]] = [sibs[to] as string, sibs[at] as string];
      for (const [i, sid] of sibs.entries())
        await tx.execute(sql`update content_nodes set position = ${i} where id = ${sid}`);
    });
  }

  /** Deletes a node and everything under it, unless a student has already worked on it. */
  deleteNode(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const node = await this.node(tx, s, id);
      const ids = (
        await tx.execute<{ id: string }>(sql`
          with recursive sub as (select id from content_nodes where id = ${id}
            union all select c.id from content_nodes c join sub on c.parent_id = sub.id)
          select id from sub`)
      ).rows.map((r) => r.id);
      const list = inList(ids);
      const used = await tx.execute(
        sql`select 1 from lesson_progress where node_id in (${list}) limit 1`,
      );
      if (used.rows.length) throw new AppError('CONTENT_HAS_PROGRESS');
      await tx.execute(sql`delete from lesson_blocks where node_id in (${list})`);
      await tx.execute(sql`delete from content_nodes where id in (${list})`);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'content.node_deleted',
        entityType: 'content_node',
        entityId: id,
        meta: { title: node.title, removed: ids.length },
      });
    });
  }

  // ── Teacher: lessons ───────────────────────────────────────────────────

  getLesson(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const n = await this.node(tx, s, id);
      if (n.kind !== 'lesson') throw new AppError('RESOURCE_NOT_FOUND');
      return { node: shape(n), blocks: await this.blocks(tx, id) };
    });
  }

  private async blocks(tx: Tx, nodeId: string) {
    const rows = (
      await tx.execute<{
        id: string;
        kind: string;
        body: string | null;
        caption: string | null;
        file_id: string | null;
        assessment_id: string | null;
        quiz_id: string | null;
        title: string | null;
      }>(sql`
        select b.id, b.kind, b.body, b.caption, b.file_id, b.assessment_id, z.id as quiz_id, a.title
        from lesson_blocks b
        left join assessments a on a.id = b.assessment_id
        left join quizzes z on z.assessment_id = b.assessment_id and z.status in ('live', 'closed')
        where b.node_id = ${nodeId} order by b.position`)
    ).rows;
    return rows.map((b) => ({
      id: b.id,
      kind: b.kind,
      body: b.body,
      caption: b.caption,
      fileId: b.file_id,
      assessmentId: b.assessment_id,
      quizId: b.quiz_id,
      quizTitle: b.title,
    }));
  }

  /** Replaces a lesson's components. Files must be uploaded media of the right kind, quizzes this course's own. */
  saveBlocks(s: Scope, id: string, blocks: BlockInput[]) {
    return this.tenant(s, async (tx) => {
      const n = await this.node(tx, s, id);
      if (n.kind !== 'lesson') throw invalid('node', 'only a lesson has components');
      const kinds = await mediaKinds(
        tx,
        blocks.map((b) => b.fileId),
      );
      const own = new Set(
        (
          await tx.execute<{ id: string }>(
            sql`select id from assessments where course_id = ${n.course_id}`,
          )
        ).rows.map((r) => r.id),
      );
      const problems: { path: string; message: string }[] = [];
      blocks.forEach((b, i) => {
        const at = `blocks.${i}`;
        if (b.kind === 'text' && !b.body?.trim())
          problems.push({ path: `${at}.body`, message: 'write some text' });
        if (b.kind === 'link' && !/^https?:\/\/[^\s]+$/i.test(b.body ?? ''))
          problems.push({
            path: `${at}.body`,
            message: 'a link must start with http:// or https://',
          });
        if (['image', 'audio', 'pdf'].includes(b.kind) && kinds.get(b.fileId ?? '') !== b.kind)
          problems.push({ path: `${at}.fileId`, message: `upload a ${b.kind} file` });
        if (b.kind === 'quiz' && !own.has(b.assessmentId ?? ''))
          problems.push({ path: `${at}.assessmentId`, message: 'choose a quiz of this course' });
      });
      if (problems.length) throw new AppError('VALIDATION_FAILED', problems);
      await tx.execute(sql`delete from lesson_blocks where node_id = ${id}`);
      for (const [i, b] of blocks.entries()) {
        await tx.execute(sql`
          insert into lesson_blocks (institution_id, campus_id, node_id, position, kind, body, caption, file_id, assessment_id)
          values (${s.institutionId}, ${n.campus_id}, ${id}, ${i}, ${b.kind}, ${b.body?.trim() || null}, ${b.caption?.trim() || null}, ${b.fileId ?? null}, ${b.assessmentId ?? null})`);
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'content.lesson_saved',
        entityType: 'content_node',
        entityId: id,
        meta: { blocks: blocks.length },
      });
      return { saved: blocks.length };
    });
  }

  // ── Library: share a course's lessons and copy them ────────────────────

  share(s: Scope, courseId: string, shared: boolean) {
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, courseId);
      await tx.execute(sql`update courses set library_shared = ${shared} where id = ${courseId}`);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: shared ? 'content.shared' : 'content.unshared',
        entityType: 'course',
        entityId: courseId,
      });
    });
  }

  /** Courses colleagues in the campus have shared, with how much each holds. */
  library(s: Scope) {
    return this.tenant(s, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        teacher: string | null;
        lessons: number;
      }>(sql`
        select c.id, c.name, u.display_name as teacher,
               (select count(*)::int from content_nodes n where n.course_id = c.id and n.kind = 'lesson') as lessons
        from courses c left join users u on u.id = c.teacher_user_id
        where c.library_shared order by c.name`);
      return r.rows;
    });
  }

  /** Copies another course's outline and lessons in, as drafts. Quizzes are not copied: they belong to their course. */
  copyFrom(s: Scope, targetId: string, sourceId: string) {
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, targetId);
      const [src] = (
        await tx.execute<{ shared: boolean }>(
          sql`select library_shared as shared from courses where id = ${sourceId}`,
        )
      ).rows;
      if (!src) throw new AppError('RESOURCE_NOT_FOUND');
      if (!src.shared) await assertCourse(tx, s, sourceId); // not shared: only its own teacher or an administrator
      if (targetId === sourceId) throw invalid('sourceId', 'choose a different course');
      const campus = await this.campusOf(tx, targetId);
      const nodes = (
        await tx.execute<NodeRow>(
          sql`select ${NODE_COLS} from content_nodes where course_id = ${sourceId} order by position`,
        )
      ).rows;
      const blocks = (
        await tx.execute<{
          node_id: string;
          position: number;
          kind: string;
          body: string | null;
          caption: string | null;
          file_id: string | null;
        }>(
          sql`select b.node_id, b.position, b.kind, b.body, b.caption, b.file_id from lesson_blocks b join content_nodes n on n.id = b.node_id where n.course_id = ${sourceId} and b.kind <> 'quiz'`,
        )
      ).rows;
      const base =
        (
          await tx.execute<{ n: number }>(
            sql`select coalesce(max(position), -1) + 1 as n from content_nodes where course_id = ${targetId} and parent_id is null`,
          )
        ).rows[0]?.n ?? 0;
      const ids = new Map(nodes.map((n) => [n.id, randomUUID()]));
      // Parents before children, so the self-reference holds at every step.
      const depth = (n: NodeRow): number =>
        n.parent_id ? 1 + depth(nodes.find((x) => x.id === n.parent_id) as NodeRow) : 0;
      for (const n of [...nodes].sort((a, b) => depth(a) - depth(b))) {
        await tx.execute(sql`
          insert into content_nodes (institution_id, campus_id, id, course_id, parent_id, kind, title, description, skill, position, status)
          values (${s.institutionId}, ${campus}, ${ids.get(n.id)}, ${targetId}, ${n.parent_id ? ids.get(n.parent_id) : null}, ${n.kind}, ${n.title}, ${n.description}, ${n.skill},
                  ${n.parent_id ? n.position : n.position + base}, 'draft')`);
      }
      for (const b of blocks) {
        await tx.execute(sql`
          insert into lesson_blocks (institution_id, campus_id, node_id, position, kind, body, caption, file_id)
          values (${s.institutionId}, ${campus}, ${ids.get(b.node_id)}, ${b.position}, ${b.kind}, ${b.body}, ${b.caption}, ${b.file_id})`);
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'content.copied',
        entityType: 'course',
        entityId: targetId,
        meta: { from: sourceId, nodes: nodes.length },
      });
      return { copied: nodes.length };
    });
  }

  // ── Student ────────────────────────────────────────────────────────────

  private async enrolled(tx: Tx, a: Actor, courseId: string) {
    const r = await tx.execute(
      sql`select 1 from enrollments where course_id = ${courseId} and student_user_id = ${a.userId}`,
    );
    if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  }

  /** The outline a student sees: only what is published and open, with what they have finished. */
  myCourse(a: Actor, courseId: string) {
    return this.tenant(a, async (tx) => {
      await this.enrolled(tx, a, courseId);
      const [c] = (
        await tx.execute<{ name: string }>(sql`select name from courses where id = ${courseId}`)
      ).rows;
      const rows = (
        await tx.execute<{
          id: string;
          parent_id: string | null;
          kind: NodeKind;
          title: string;
          description: string | null;
          position: number;
          done: boolean;
        }>(sql`
          select n.id, n.parent_id, n.kind, n.title, n.description, n.position, (p.completed_at is not null) as done
          from content_nodes n left join lesson_progress p on p.node_id = n.id and p.student_user_id = ${a.userId}
          where n.course_id = ${courseId} and content_node_visible(n.id) order by n.position, n.created_at`)
      ).rows;
      const lessons = rows.filter((r) => r.kind === 'lesson');
      return {
        course: { id: courseId, name: c?.name ?? '' },
        progress: { done: lessons.filter((l) => l.done).length, total: lessons.length },
        nodes: rows.map((r) => ({
          id: r.id,
          parentId: r.parent_id,
          kind: r.kind,
          title: r.title,
          description: r.description,
          done: r.done,
        })),
      };
    });
  }

  myLesson(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [n] = (
        await tx.execute<NodeRow & { done: boolean; seconds: number | null }>(sql`
          select ${NODE_COLS}, (select completed_at is not null from lesson_progress p where p.node_id = n.id and p.student_user_id = ${a.userId}) as done,
                 (select seconds from lesson_progress p where p.node_id = n.id and p.student_user_id = ${a.userId}) as seconds
          from content_nodes n where id = ${id} and kind = 'lesson' and content_node_visible(id)`)
      ).rows;
      if (!n) throw new AppError('RESOURCE_NOT_FOUND');
      await this.enrolled(tx, a, n.course_id);
      return {
        node: { id: n.id, courseId: n.course_id, title: n.title, description: n.description },
        done: Boolean(n.done),
        blocks: await this.blocks(tx, id),
      };
    });
  }

  /**
   * Marks the lesson finished (safe to repeat) and, in the same transaction, gives its points once and
   * records the day. Repeating changes nothing: the reward is keyed on the lesson.
   */
  complete(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const lesson = await this.visibleLesson(tx, a, id);
      await tx.execute(sql`
        insert into lesson_progress (institution_id, campus_id, student_user_id, node_id, completed_at)
        values (${a.institutionId}, ${lesson.campus_id}, ${a.userId}, ${id}, now())
        on conflict (student_user_id, node_id)
        do update set completed_at = coalesce(lesson_progress.completed_at, excluded.completed_at), last_seen_at = now()`);
      const who = {
        institutionId: a.institutionId,
        campusId: lesson.campus_id,
        studentUserId: a.userId,
      };
      const given = await award(tx, who, {
        kind: 'lesson_completed',
        ref: id,
        points: POINTS.lessonCompleted,
        courseId: lesson.courseId,
        nodeId: id,
      });
      if (given) await touchActivity(tx, who);
      return {
        completed: true,
        points: given ? POINTS.lessonCompleted : 0,
        badges: given ? await evaluateBadges(tx, who) : [],
      };
    });
  }

  /** Adds reading time. Capped per call and by the time actually elapsed, so it cannot be inflated. */
  ping(a: Actor, id: string, seconds: number) {
    return this.tenant(a, async (tx) => {
      const lesson = await this.visibleLesson(tx, a, id);
      await tx.execute(sql`
        insert into lesson_progress (institution_id, campus_id, student_user_id, node_id)
        values (${a.institutionId}, ${lesson.campus_id}, ${a.userId}, ${id})
        on conflict (student_user_id, node_id) do update set
          seconds = lesson_progress.seconds + least(${seconds}::int, 60, greatest(0, extract(epoch from now() - lesson_progress.last_seen_at)::int)),
          last_seen_at = now()`);
    });
  }

  private async visibleLesson(tx: Tx, a: Actor, id: string) {
    const [n] = (
      await tx.execute<{ course_id: string; campus_id: string; title: string }>(
        sql`select course_id, campus_id, title from content_nodes where id = ${id} and kind = 'lesson' and content_node_visible(id)`,
      )
    ).rows;
    if (!n) throw new AppError('RESOURCE_NOT_FOUND');
    await this.enrolled(tx, a, n.course_id);
    return { id, courseId: n.course_id, campus_id: n.campus_id, title: n.title };
  }
}
