import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { unknownPlaceholders } from '../../letters/domain/templates.js';
import { inInstitute, orgRun } from './org-run.js';

export type SharedKind = 'letter_template' | 'message_template' | 'policy' | 'course';
type Row = Record<string, unknown>;

interface CourseNode {
  ref: number;
  parent: number | null;
  kind: 'chapter' | 'section' | 'lesson';
  title: string;
  description: string | null;
  skill: string | null;
  position: number;
  blocks: { kind: 'text' | 'link'; body: string; caption: string | null }[];
}
export interface CoursePayload {
  name: string;
  code: string | null;
  nodes: CourseNode[];
  /** Lessons' pictures, recordings, PDFs and quizzes belong to the institute that made them and are not shared. */
  skipped: number;
}

/**
 * Copies of another kind (message templates) plug in here from their own module; until one does,
 * copying that kind answers ORG_SHARED_KIND_UNAVAILABLE.
 */
export type CopyHandler = (
  tx: Tx,
  ctx: {
    actor: Actor;
    institutionId: string;
    campusId: string | null;
    item: { id: string; title: string; payload: Row };
  },
) => Promise<string>;
const EXTRA_COPIERS = new Map<SharedKind, CopyHandler>();
export const registerSharedCopier = (kind: SharedKind, fn: CopyHandler) =>
  EXTRA_COPIERS.set(kind, fn);

const slug = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);

@Injectable()
export class SharedLibraryService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async list(a: Actor, kind?: SharedKind) {
    return orgRun(this.db, a, async (tx) => {
      const items = (
        await tx.execute<Row>(sql`
          select i.id, i.kind, i.title, i.payload, i.created_at as "createdAt",
            coalesce((select json_agg(json_build_object('institutionId', c.institution_id, 'institution', n.legal_name, 'copiedAt', c.copied_at) order by c.copied_at)
                      from org_shared_copies c join institutions n on n.id = c.institution_id where c.item_id = i.id), '[]'::json) as copies
          from org_shared_items i
          where i.archived_at is null ${kind ? sql`and i.kind = ${kind}` : sql``}
          order by i.created_at desc`)
      ).rows;
      const institutes = (
        await tx.execute<Row>(
          sql`select id, legal_name as name from institutions where organization_id = current_org_id() order by created_at`,
        )
      ).rows;
      // The campuses of each institute, so a course copy can say where it lands (an institute with several campuses needs the choice).
      for (const i of institutes)
        i.campuses = await inInstitute(
          tx,
          a.institutionId,
          String(i.id),
          async () =>
            (
              await tx.execute<Row>(
                sql`select id, name from campuses where status = 'active' order by created_at`,
              )
            ).rows,
        );
      return {
        institutes,
        items: items.map((i) => {
          const p = i.payload as Record<string, unknown>;
          return { ...i, payload: undefined, preview: this.preview(i.kind as SharedKind, p) };
        }),
      };
    });
  }

  private preview(kind: SharedKind, p: Record<string, unknown>): string {
    if (kind === 'course') {
      const c = p as unknown as CoursePayload;
      return `${c.nodes.filter((x) => x.kind === 'lesson').length} lessons${c.skipped ? `, ${c.skipped} pictures, files or quizzes not shared` : ''}`;
    }
    return String(p.body ?? '').slice(0, 160);
  }

  /** The full text of one item (to read before copying). */
  async get(a: Actor, id: string) {
    return orgRun(this.db, a, async (tx) => {
      const r = (
        await tx.execute<Row>(
          sql`select id, kind, title, payload from org_shared_items where id = ${id} and archived_at is null`,
        )
      ).rows[0];
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      return r;
    });
  }

  async create(
    a: Actor,
    input:
      | { kind: 'letter_template'; title: string; audience: 'student' | 'staff'; body: string }
      | { kind: 'policy'; title: string; body: string }
      | { kind: 'message_template'; title: string; channel: string; body: string }
      | { kind: 'course'; title?: string; institutionId: string; courseId: string },
  ) {
    return orgRun(this.db, a, async (tx) => {
      let title: string;
      let payload: Record<string, unknown>;
      if (input.kind === 'course') {
        const snap = await inInstitute(tx, a.institutionId, input.institutionId, () =>
          this.snapshotCourse(tx, input.courseId),
        );
        title = input.title?.trim() || snap.name;
        payload = snap as unknown as Record<string, unknown>;
      } else {
        title = input.title;
        payload =
          input.kind === 'letter_template'
            ? { audience: input.audience, body: input.body }
            : input.kind === 'message_template'
              ? { channel: input.channel, body: input.body }
              : { body: input.body };
      }
      const r = await tx.execute<{ id: string }>(sql`
        insert into org_shared_items (kind, title, payload, created_by)
        values (${input.kind}, ${title}, ${JSON.stringify(payload)}::jsonb, ${a.userId}) returning id`);
      const id = r.rows[0]?.id as string;
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'org.shared_item_added',
        entityType: 'org_shared_item',
        entityId: id,
        meta: { kind: input.kind, title },
      });
      return { id };
    });
  }

  async archive(a: Actor, id: string) {
    return orgRun(this.db, a, async (tx) => {
      const r = await tx.execute(
        sql`update org_shared_items set archived_at = now() where id = ${id} and archived_at is null returning id`,
      );
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'org.shared_item_archived',
        entityType: 'org_shared_item',
        entityId: id,
      });
    });
  }

  /** The course's text and link lessons as plain data (read inside the institute that owns it). */
  private async snapshotCourse(tx: Tx, courseId: string): Promise<CoursePayload> {
    const c = (
      await tx.execute<{ name: string; code: string | null }>(
        sql`select name, code from courses where id = ${courseId}`,
      )
    ).rows[0];
    if (!c) throw new AppError('RESOURCE_NOT_FOUND');
    const nodes = (
      await tx.execute<{
        id: string;
        parent_id: string | null;
        kind: CourseNode['kind'];
        title: string;
        description: string | null;
        skill: string | null;
        position: number;
      }>(
        sql`select id, parent_id, kind, title, description, skill, position from content_nodes where course_id = ${courseId} order by position, created_at`,
      )
    ).rows;
    const blocks = (
      await tx.execute<{
        node_id: string;
        kind: string;
        body: string | null;
        caption: string | null;
      }>(
        sql`select b.node_id, b.kind, b.body, b.caption from lesson_blocks b join content_nodes n on n.id = b.node_id where n.course_id = ${courseId} order by b.position`,
      )
    ).rows;
    const ref = new Map(nodes.map((n, i) => [n.id, i]));
    let skipped = 0;
    const out: CourseNode[] = nodes.map((n, i) => ({
      ref: i,
      parent: n.parent_id ? (ref.get(n.parent_id) ?? null) : null,
      kind: n.kind,
      title: n.title,
      description: n.description,
      skill: n.skill,
      position: n.position,
      blocks: [],
    }));
    for (const b of blocks) {
      const node = out[ref.get(b.node_id) ?? -1];
      if (!node) continue;
      if ((b.kind === 'text' || b.kind === 'link') && b.body)
        node.blocks.push({ kind: b.kind, body: b.body, caption: b.caption });
      else skipped++;
    }
    return { name: c.name, code: c.code, nodes: out, skipped };
  }

  /** Copies an item into one institute. A second copy of the same item into the same institute returns the first. */
  async copy(a: Actor, itemId: string, input: { institutionId: string; campusId?: string }) {
    return orgRun(this.db, a, async (tx) => {
      const item = (
        await tx.execute<{ id: string; kind: SharedKind; title: string; payload: Row }>(
          sql`select id, kind, title, payload from org_shared_items where id = ${itemId} and archived_at is null`,
        )
      ).rows[0];
      if (!item) throw new AppError('RESOURCE_NOT_FOUND');
      const had = (
        await tx.execute<{ local_ref: string | null }>(
          sql`select local_ref from org_shared_copies where item_id = ${itemId} and institution_id = ${input.institutionId}`,
        )
      ).rows[0];
      if (had) return { copied: false, alreadyCopied: true, localRef: had.local_ref };
      const ref = await inInstitute(tx, a.institutionId, input.institutionId, async () => {
        const ctx = {
          actor: a,
          institutionId: input.institutionId,
          campusId: input.campusId ?? null,
          item,
        };
        const localRef = await this.copyInto(tx, ctx);
        await recordAudit(tx, {
          institutionId: input.institutionId,
          actorUserId: a.userId,
          action: 'org.shared_item_received',
          entityType: 'org_shared_item',
          entityId: item.id,
          meta: { kind: item.kind, title: item.title },
        });
        return localRef;
      });
      await tx.execute(
        sql`insert into org_shared_copies (item_id, institution_id, local_ref, copied_by) values (${itemId}, ${input.institutionId}, ${ref}, ${a.userId})`,
      );
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'org.shared_item_copied',
        entityType: 'org_shared_item',
        entityId: itemId,
        meta: { institutionId: input.institutionId },
      });
      return { copied: true, alreadyCopied: false, localRef: ref };
    });
  }

  private async copyInto(
    tx: Tx,
    ctx: {
      actor: Actor;
      institutionId: string;
      campusId: string | null;
      item: { id: string; kind: SharedKind; title: string; payload: Row };
    },
  ): Promise<string> {
    const { item, institutionId, actor } = ctx;
    const p = item.payload;
    if (item.kind === 'letter_template') {
      const audience = String(p.audience);
      const custom = (
        await tx.execute<{ key: string }>(
          sql`select key from custom_fields where audience = ${audience} and archived_at is null`,
        )
      ).rows.map((x) => x.key);
      const bad = unknownPlaceholders(String(p.body), custom);
      if (bad.length)
        throw new AppError('LETTER_TEMPLATE_INVALID', [
          { path: 'body', message: `Unknown in this institute: ${bad.join(', ')}` },
        ]);
      const key = `custom_shared_${slug(item.title)}_${item.id.slice(0, 8)}`;
      await tx.execute(sql`
        insert into letter_templates (institution_id, key, title, audience, body)
        values (${institutionId}, ${key}, ${item.title}, ${audience}, ${String(p.body)})
        on conflict (institution_id, key) do update set title = excluded.title, body = excluded.body, archived_at = null, updated_at = now()`);
      return key;
    }
    if (item.kind === 'policy') {
      const r = await tx.execute<{ id: string }>(sql`
        insert into institute_policies (institution_id, title, body, source_item_id, created_by)
        values (${institutionId}, ${item.title}, ${String(p.body)}, ${item.id}, ${actor.userId}) returning id`);
      return r.rows[0]?.id as string;
    }
    if (item.kind === 'course') return this.copyCourse(tx, ctx, p as unknown as CoursePayload);
    const extra = EXTRA_COPIERS.get(item.kind);
    if (!extra) throw new AppError('ORG_SHARED_KIND_UNAVAILABLE');
    const campus = await this.campusFor(tx, ctx.campusId);
    return extra(tx, { ...ctx, campusId: campus, item });
  }

  /** The campus a copied course lands in: the one asked for, or the only active campus. */
  private async campusFor(tx: Tx, asked: string | null): Promise<string> {
    const rows = (
      await tx.execute<{ id: string }>(
        sql`select id from campuses where status = 'active' order by created_at`,
      )
    ).rows;
    if (asked) {
      if (!rows.some((c) => c.id === asked))
        throw invalid('campusId', 'not an active campus of that institute');
      return asked;
    }
    if (rows.length !== 1) throw invalid('campusId', 'choose a campus');
    return rows[0]?.id as string;
  }

  private async copyCourse(
    tx: Tx,
    ctx: { institutionId: string; campusId: string | null; actor: Actor },
    c: CoursePayload,
  ): Promise<string> {
    const campus = await this.campusFor(tx, ctx.campusId);
    const course = await tx.execute<{ id: string }>(sql`
      insert into courses (institution_id, campus_id, name, code, library_shared)
      values (${ctx.institutionId}, ${campus}, ${c.name}, null, false) returning id`);
    const courseId = course.rows[0]?.id as string;
    const ids = new Map<number, string>();
    for (const n of c.nodes) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into content_nodes (institution_id, campus_id, course_id, parent_id, kind, title, description, skill, position, status)
        values (${ctx.institutionId}, ${campus}, ${courseId}, ${n.parent === null ? null : (ids.get(n.parent) ?? null)}, ${n.kind}, ${n.title}, ${n.description}, ${n.skill}, ${n.position}, 'draft')
        returning id`);
      const nid = r.rows[0]?.id as string;
      ids.set(n.ref, nid);
      let pos = 0;
      for (const b of n.blocks)
        await tx.execute(sql`
          insert into lesson_blocks (institution_id, campus_id, node_id, position, kind, body, caption)
          values (${ctx.institutionId}, ${campus}, ${nid}, ${pos++}, ${b.kind}, ${b.body}, ${b.caption})`);
    }
    return courseId;
  }

  /** What an institute received (read by its own staff). */
  async policies(a: Actor) {
    return this.db.withTenant(
      { tenantId: a.institutionId, actorUserId: a.userId, campus: a.campus },
      async (tx) =>
        (
          await tx.execute<Row>(
            sql`select id, title, body, created_at as "createdAt" from institute_policies order by created_at desc`,
          )
        ).rows,
    );
  }
}
