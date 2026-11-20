import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { FILE_STORE, type FileStore } from '../../../platform/storage/storage.js';

export type FileKind = 'image' | 'audio' | 'pdf';
const MB = 1024 * 1024;
export const LIMITS: Record<FileKind, number> = { image: 5 * MB, audio: 8 * MB, pdf: 8 * MB };

const starts = (b: Buffer, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const text = (b: Buffer, s: string, at = 0) =>
  b.subarray(at, at + s.length).toString('latin1') === s;

/** What a file really is, from its first bytes. Anything not listed (SVG, HTML, video) is refused. */
export function sniff(b: Buffer): { kind: FileKind; contentType: string } | null {
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { kind: 'image', contentType: 'image/png' };
  if (starts(b, [0xff, 0xd8, 0xff])) return { kind: 'image', contentType: 'image/jpeg' };
  if (text(b, 'GIF87a') || text(b, 'GIF89a')) return { kind: 'image', contentType: 'image/gif' };
  if (text(b, 'RIFF') && text(b, 'WEBP', 8)) return { kind: 'image', contentType: 'image/webp' };
  if (text(b, '%PDF-')) return { kind: 'pdf', contentType: 'application/pdf' };
  if (text(b, 'ID3') || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0))
    return { kind: 'audio', contentType: 'audio/mpeg' };
  if (text(b, 'OggS')) return { kind: 'audio', contentType: 'audio/ogg' };
  if (text(b, 'RIFF') && text(b, 'WAVE', 8)) return { kind: 'audio', contentType: 'audio/wav' };
  if (text(b, 'ftyp', 4) && (text(b, 'M4A ', 8) || text(b, 'M4B ', 8)))
    return { kind: 'audio', contentType: 'audio/mp4' };
  return null;
}

@Injectable()
export class FilesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  async upload(a: Actor, name: string, body: Buffer) {
    if (!this.store) throw new AppError('STORAGE_NOT_CONFIGURED');
    const type = sniff(body);
    if (!type) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    if (body.length > LIMITS[type.kind]) throw new AppError('PAYLOAD_TOO_LARGE');
    const campusId = 'campusId' in a.campus ? a.campus.campusId : undefined;
    if (!campusId) throw new AppError('CAMPUS_NOT_SELECTED');

    const id = randomUUID();
    const key = `${a.institutionId}/${id}`;
    const quota = this.env.STORAGE_QUOTA_MB * MB;
    // Checked and recorded in one transaction; the bytes are stored after the quota passes.
    return this.db.withTenant(tenantCtx(a), async (tx) => {
      const used = (
        await tx.execute<{ n: string }>(
          sql`select coalesce(sum(size_bytes), 0)::text as n from files`,
        )
      ).rows[0]?.n;
      if (Number(used) + body.length > quota) throw new AppError('FILE_QUOTA_EXCEEDED');
      await this.store?.put(key, body, type.contentType);
      await tx.execute(sql`
        insert into files (institution_id, campus_id, id, uploaded_by, kind, content_type, size_bytes, original_name, storage_key)
        values (${a.institutionId}, ${campusId}, ${id}, ${a.userId}, ${type.kind}, ${type.contentType}, ${body.length}, ${name.slice(0, 200) || 'file'}, ${key})`);
      return { id, kind: type.kind, contentType: type.contentType, sizeBytes: body.length };
    });
  }

  /**
   * Staff read any file of their campus. A student reads a file only through something they can
   * already see (a question of a quiz they may take, a published lesson of a course they are in).
   */
  async read(a: Actor, id: string, who: { staff: boolean }) {
    if (!this.store) throw new AppError('STORAGE_NOT_CONFIGURED');
    const meta = await this.db.withTenant(tenantCtx(a), async (tx) => {
      const [f] = (
        await tx.execute<{
          kind: FileKind;
          content_type: string;
          storage_key: string;
          original_name: string;
        }>(sql`select kind, content_type, storage_key, original_name from files where id = ${id}`)
      ).rows;
      if (!f || (!who.staff && !(await studentSeesFile(tx, a.userId, id))))
        throw new AppError('RESOURCE_NOT_FOUND');
      return f;
    });
    const body = await this.store.get(meta.storage_key);
    if (!body) throw new AppError('RESOURCE_NOT_FOUND');
    return { body, kind: meta.kind, contentType: meta.content_type, name: meta.original_name };
  }
}

/** Every way a file can legitimately reach a student. Extended as new features reference files. */
export async function studentSeesFile(tx: Tx, userId: string, fileId: string): Promise<boolean> {
  const r = await tx.execute(sql`
    select 1 from quiz_questions q
    join quizzes z on z.id = q.quiz_id and z.status in ('live', 'closed')
    join assessments s on s.id = z.assessment_id
    where q.media_file_id = ${fileId}
      and exists (select 1 from enrollments e where e.course_id = s.course_id and e.student_user_id = ${userId})
      and (not exists (select 1 from quiz_assignees x where x.quiz_id = z.id)
           or exists (select 1 from quiz_assignees x where x.quiz_id = z.id and x.student_user_id = ${userId}))
    limit 1`);
  if (r.rows.length > 0) return true;
  // A published lesson of a course they are in, or a published pathway assigned to them.
  const other = await tx.execute(sql`
    select 1 from lesson_blocks b join content_nodes n on n.id = b.node_id
    where b.file_id = ${fileId} and content_node_visible(n.id)
      and exists (select 1 from enrollments e where e.course_id = n.course_id and e.student_user_id = ${userId})
    union all
    select 1 from pathway_resources pr join pathways p on p.id = pr.pathway_id and p.status = 'published'
    join pathway_students ps on ps.pathway_id = p.id and ps.student_user_id = ${userId}
    where pr.file_id = ${fileId}
    limit 1`);
  return other.rows.length > 0;
}

/** The kind (image, audio, pdf) of each file id, for those that exist in this organization. */
export async function mediaKinds(
  tx: Tx,
  ids: (string | null | undefined)[],
): Promise<Map<string, FileKind>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!list.length) return new Map();
  const r = await tx.execute<{ id: string; kind: FileKind }>(
    sql`select id, kind from files where id in (${inList(list)})`,
  );
  return new Map(r.rows.map((x) => [x.id, x.kind]));
}
