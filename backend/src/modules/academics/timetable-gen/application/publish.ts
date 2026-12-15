import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../../platform/audit/audit.js';
import type { Actor } from '../../../../platform/authz/actor.js';
import type { Tx } from '../../../../platform/db/db.js';
import { pgConstraint } from '../../../../platform/db/tenant-service.js';
import { AppError } from '../../../../platform/errors/app-error.js';
import type { PlacedLesson, Violation } from '../domain/types.js';
import { validateTimetable } from '../domain/validator.js';
import { humanize, loadGenInput } from './gen-input.js';

/** The database constraints that mean "this lesson clashes", and what the person is told. */
export const SLOT_CONFLICTS = {
  timetable_version_class_slot: 'TIMETABLE_CLASS_CONFLICT',
  timetable_version_teacher_slot: 'TIMETABLE_TEACHER_CONFLICT',
  timetable_version_room_slot: 'TIMETABLE_ROOM_CONFLICT',
  timetable_teacher_clock: 'TIMETABLE_TEACHER_CONFLICT',
  timetable_versions_locked: 'TIMETABLE_VERSION_LOCKED',
  timetable_class_slot: 'TIMETABLE_CLASS_CONFLICT',
  timetable_teacher_slot: 'TIMETABLE_TEACHER_CONFLICT',
  timetable_room_slot: 'TIMETABLE_ROOM_CONFLICT',
} as const;

/** Count mismatches are "lessons still missing"; every other violation is a broken rule. */
const SOFT_KINDS = new Set<Violation['code']>(['count_mismatch', 'fixed_missing']);

export type VersionRow = {
  id: string;
  campus_id: string;
  name: string;
  status: 'draft' | 'submitted' | 'published' | 'archived';
  generation_status: string;
  params: { classIds?: string[] };
  created_by: string;
  submitted_by: string | null;
  approval_request_id: string | null;
};

export interface Checked {
  /** Broken rules: a version with any of these cannot be submitted or published. */
  hard: string[];
  /** Required lessons not placed. */
  missing: string[];
}

export async function loadVersion(tx: Tx, id: string, lock = false): Promise<VersionRow> {
  const cols = sql`id, campus_id, name, status, generation_status, params, created_by, submitted_by, approval_request_id`;
  const r = await tx.execute<VersionRow>(
    lock
      ? sql`select ${cols} from timetable_versions where id = ${id} for update`
      : sql`select ${cols} from timetable_versions where id = ${id}`,
  );
  const v = r.rows[0];
  if (!v) throw new AppError('RESOURCE_NOT_FOUND');
  return v;
}

/** Re-checks every rule against the version as it stands, with the independent validator. */
export async function checkVersion(tx: Tx, id: string): Promise<Checked> {
  const v = await loadVersion(tx, id);
  const loaded = await loadGenInput(tx, {
    campusId: v.campus_id,
    classIds: v.params.classIds ?? null,
  });
  const rows = (
    await tx.execute<{
      class_id: string;
      subject_id: string;
      day: number;
      period_id: string;
      teacher_user_id: string | null;
      room_id: string | null;
      fixed: boolean;
    }>(sql`select class_id, subject_id, day, period_id, teacher_user_id, room_id, fixed
           from timetable_version_entries where version_id = ${id}`)
  ).rows;
  const lessons: PlacedLesson[] = rows.map((e) => ({
    classId: e.class_id,
    subjectId: e.subject_id,
    day: Number(e.day),
    periodId: e.period_id,
    teacherId: e.teacher_user_id,
    roomId: e.room_id,
    fixed: e.fixed,
  }));
  const found = validateTimetable(loaded.input, lessons, null);
  const say = (x: Violation) => humanize(x.message, loaded.names);
  return {
    hard: found.filter((x) => !SOFT_KINDS.has(x.code)).map(say),
    missing: found.filter((x) => SOFT_KINDS.has(x.code)).map(say),
  };
}

const audit = (tx: Tx, a: Actor, action: string, id: string, meta?: Record<string, unknown>) =>
  recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action,
    entityType: 'timetable_version',
    entityId: id,
    meta,
  });

/**
 * Copies the version into the live timetable and locks it. Everything happens in the caller's
 * transaction (the approval decision's, or the submit's when approval is off): a clash or any
 * failure leaves the live timetable exactly as it was.
 */
export async function publishVersion(
  tx: Tx,
  a: Actor,
  v: VersionRow,
  opts: { note?: string; direct?: boolean } = {},
): Promise<void> {
  const c = await checkVersion(tx, v.id);
  if (c.hard.length)
    throw new AppError('TIMETABLE_PUBLISH_BLOCKED', { problems: c.hard.slice(0, 20) });
  const classIds = v.params.classIds ?? [];
  if (classIds.length) {
    const list = sql.join(
      classIds.map((x) => sql`${x}`),
      sql`, `,
    );
    await tx.execute(
      sql`delete from timetable_entries where campus_id = ${v.campus_id} and class_id in (${list})`,
    );
  }
  try {
    await tx.execute(
      sql`insert into timetable_entries (institution_id, campus_id, class_id, day, period_id, subject_id, teacher_user_id, room_id)
          select institution_id, campus_id, class_id, day, period_id, subject_id, teacher_user_id, room_id
          from timetable_version_entries where version_id = ${v.id} order by class_id, day, period_id`,
    );
  } catch (err) {
    const code = SLOT_CONFLICTS[pgConstraint(err) as keyof typeof SLOT_CONFLICTS];
    if (code)
      throw new AppError('TIMETABLE_PUBLISH_BLOCKED', {
        problems: [
          code === 'TIMETABLE_TEACHER_CONFLICT'
            ? 'A teacher in this version is teaching somewhere else at the same time.'
            : 'A lesson clashes with a live lesson.',
        ],
      });
    throw err;
  }
  // Teachers hold their courses through the timetable (as in the manual editor): keep that link.
  await tx.execute(sql`
    update courses c set teacher_user_id = x.teacher_user_id
    from (select distinct on (e.class_id, lower(s.name)) e.class_id, lower(s.name) as sname, e.teacher_user_id
          from timetable_version_entries e join subjects s on s.id = e.subject_id
          where e.version_id = ${v.id} and e.teacher_user_id is not null
          order by e.class_id, lower(s.name), e.day, e.period_id) x
    where c.class_id = x.class_id and lower(c.name) = x.sname and c.teacher_user_id is distinct from x.teacher_user_id`);
  await tx.execute(
    sql`update timetable_versions set status = 'archived'
        where campus_id = ${v.campus_id} and status = 'published' and id <> ${v.id}`,
  );
  await tx.execute(
    sql`update timetable_versions set status = 'published', decided_by = ${a.userId}, decided_at = now(),
          decision_note = ${opts.note?.trim() || null}, published_by = ${a.userId}, published_at = now(), locked_at = now()
        where id = ${v.id}`,
  );
  await audit(tx, a, 'timetable.version_published', v.id, {
    name: v.name,
    direct: opts.direct === true,
  });
}

/** A submitted version goes back to being a draft (rejected, or taken back by the submitter). */
export async function reopenVersion(
  tx: Tx,
  a: Actor,
  id: string,
  how: { rejected: true; note?: string } | { rejected: false },
): Promise<void> {
  const v = await loadVersion(tx, id, true);
  if (v.status !== 'submitted') return; // already decided some other way: nothing to put back
  await tx.execute(
    how.rejected
      ? sql`update timetable_versions set status = 'draft', decided_by = ${a.userId}, decided_at = now(),
              decision_note = ${how.note?.trim() || null}, submitted_by = null, submitted_at = null where id = ${id}`
      : sql`update timetable_versions set status = 'draft', submitted_by = null, submitted_at = null where id = ${id}`,
  );
  await audit(
    tx,
    a,
    how.rejected ? 'timetable.version_rejected' : 'timetable.version_withdrawn',
    id,
    {
      note: how.rejected ? how.note : undefined,
    },
  );
}
