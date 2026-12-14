import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  type ApprovalActor,
  cancelApproval,
  effectivePolicy,
  holdersOf,
  isApprovalRequired,
  requestApproval,
} from '../../../../platform/approvals/engine.js';
import type { Actor } from '../../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../../platform/db/tenant-service.js';
import { AppError } from '../../../../platform/errors/app-error.js';
import { loadGenInput } from './gen-input.js';
import {
  type Checked,
  checkVersion,
  loadVersion,
  publishVersion,
  reopenVersion,
  SLOT_CONFLICTS,
  type VersionRow,
} from './publish.js';
import { assertRoomFits, assertWorkingDay, workingDaysOf } from './rules.js';

export const PUBLISH_KIND = 'timetable_publish';

@Injectable()
export class VersionsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  private load(tx: Tx, id: string, lock = false): Promise<VersionRow> {
    return loadVersion(tx, id, lock);
  }
  private editable(v: VersionRow) {
    if (v.status !== 'draft' || ['queued', 'running'].includes(v.generation_status))
      throw new AppError('TIMETABLE_VERSION_LOCKED');
  }

  // ── reading ──────────────────────────────────────────────────────────────
  list(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          campus_id: string;
          campus: string;
          name: string;
          status: string;
          source: string;
          generation_status: string;
          progress: number;
          stage: string | null;
          error: string | null;
          outcome: string | null;
          quality: number | null;
          created_by: string;
          author: string | null;
          created_at: string;
          published_at: string | null;
          lessons: number;
          unplaced: number;
        }>(sql`
          select v.id, v.campus_id, c.name as campus, v.name, v.status, v.source, v.generation_status, v.progress, v.stage,
                 v.error, v.outcome, v.quality, v.created_by, u.display_name as author, v.created_at, v.published_at,
                 (select count(*)::int from timetable_version_entries e where e.version_id = v.id) as lessons,
                 (select coalesce(sum((x->>'count')::int), 0)::int from jsonb_array_elements(v.unplaced) x) as unplaced
          from timetable_versions v join campuses c on c.id = v.campus_id
          left join users u on u.id = v.created_by
          order by v.created_at desc limit 200`)
      ).rows.map((v) => ({
        id: v.id,
        campusId: v.campus_id,
        campus: v.campus,
        name: v.name,
        status: v.status,
        source: v.source,
        generationStatus: v.generation_status,
        progress: v.progress,
        stage: v.stage,
        error: v.error,
        outcome: v.outcome,
        quality: v.quality,
        createdBy: v.author,
        createdAt: v.created_at,
        publishedAt: v.published_at,
        lessons: v.lessons,
        unplaced: v.unplaced,
      })),
    );
  }

  get(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = (
        await tx.execute<Record<string, unknown>>(sql`
          select v.id, v.campus_id, c.name as campus, v.name, v.status, v.source, v.generation_status, v.progress, v.stage,
                 v.error, v.params, v.outcome, v.quality, v.breakdown, v.issues, v.unplaced, v.stats,
                 v.created_by, u.display_name as author, v.created_at, v.submitted_by, su.display_name as submitter,
                 v.submitted_at, v.decided_by, du.display_name as decider, v.decided_at, v.decision_note,
                 v.published_at, v.approval_request_id,
                 (select count(*)::int from timetable_version_entries e where e.version_id = v.id) as lessons
          from timetable_versions v join campuses c on c.id = v.campus_id
          left join users u on u.id = v.created_by left join users su on su.id = v.submitted_by
          left join users du on du.id = v.decided_by
          where v.id = ${id}`)
      ).rows[0];
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      const campusId = r.campus_id as string;
      const periods = (
        await tx.execute<{
          id: string;
          period_no: number;
          name: string;
          starts_at: string;
          ends_at: string;
          is_break: boolean;
        }>(
          sql`select id, period_no, name, starts_at::text, ends_at::text, is_break from timetable_periods
              where campus_id = ${campusId} or campus_id is null order by starts_at`,
        )
      ).rows.map((p) => ({
        id: p.id,
        campusId,
        periodNo: p.period_no,
        name: p.name,
        startsAt: p.starts_at.slice(0, 5),
        endsAt: p.ends_at.slice(0, 5),
        isBreak: p.is_break,
      }));
      return {
        id: r.id as string,
        campusId,
        campus: r.campus as string,
        name: r.name as string,
        status: r.status as string,
        source: r.source as string,
        generationStatus: r.generation_status as string,
        progress: r.progress as number,
        stage: r.stage as string | null,
        error: r.error as string | null,
        params: r.params,
        outcome: r.outcome as string | null,
        quality: r.quality as number | null,
        breakdown: r.breakdown,
        issues: r.issues,
        unplaced: r.unplaced,
        stats: r.stats,
        createdBy: r.author as string | null,
        createdAt: r.created_at as string,
        submittedBy: r.submitter as string | null,
        submittedAt: r.submitted_at as string | null,
        decidedBy: r.decider as string | null,
        decidedAt: r.decided_at as string | null,
        decisionNote: r.decision_note as string | null,
        publishedAt: r.published_at as string | null,
        approvalRequestId: r.approval_request_id as string | null,
        lessons: r.lessons as number,
        periods,
        days: await workingDaysOf(tx),
      };
    });
  }

  /** Lessons of a version in the same shape as the live timetable view, so the same grid shows both. */
  entries(a: Actor, id: string, by: { classId?: string; teacherUserId?: string; roomId?: string }) {
    return this.tenant(a, async (tx) => {
      await this.load(tx, id);
      const conds = [
        sql`e.version_id = ${id}`,
        by.classId ? sql`e.class_id = ${by.classId}` : undefined,
        by.teacherUserId ? sql`e.teacher_user_id = ${by.teacherUserId}` : undefined,
        by.roomId ? sql`e.room_id = ${by.roomId}` : undefined,
      ].filter((c): c is ReturnType<typeof sql> => c !== undefined);
      const r = await tx.execute<{
        class_id: string;
        class_name: string;
        day: number;
        period_id: string;
        subject_id: string;
        subject: string;
        teacher_id: string | null;
        teacher: string | null;
        room_id: string | null;
        room: string | null;
        fixed: boolean;
      }>(sql`
        select e.class_id, c.name as class_name, e.day, e.period_id, e.subject_id, s.name as subject,
               e.teacher_user_id as teacher_id, u.display_name as teacher, e.room_id, r.name as room, e.fixed
        from timetable_version_entries e
        join classes c on c.id = e.class_id join subjects s on s.id = e.subject_id
        left join users u on u.id = e.teacher_user_id left join rooms r on r.id = e.room_id
        left join timetable_periods p on p.id = e.period_id
        where ${sql.join(conds, sql` and `)}
        order by e.day, p.starts_at`);
      return r.rows.map((x) => ({
        classId: x.class_id,
        className: x.class_name,
        day: Number(x.day),
        periodId: x.period_id,
        subjectId: x.subject_id,
        subject: x.subject,
        teacherUserId: x.teacher_id,
        teacher: x.teacher,
        roomId: x.room_id,
        room: x.room,
        fixed: x.fixed,
      }));
    });
  }

  /** Re-checks every rule against the version as it stands (what the draft editor shows after each edit). */
  check(a: Actor, id: string): Promise<Checked> {
    return this.tenant(a, (tx) => this.checkIn(tx, id));
  }

  private checkIn(tx: Tx, id: string): Promise<Checked> {
    return checkVersion(tx, id);
  }

  // ── making and editing drafts ────────────────────────────────────────────
  /** A hand-made draft: empty, or a copy of the campus's live timetable. */
  createDraft(a: Actor, input: { name: string; from: 'empty' | 'live' }) {
    if (!('campusId' in a.campus))
      throw new AppError('VALIDATION_FAILED', [{ path: 'campusId', message: 'choose a campus' }]);
    const campusId = a.campus.campusId;
    return this.tenant(a, async (tx) => {
      const loaded = await loadGenInput(tx, { campusId });
      const id = (
        await tx.execute<{ id: string }>(
          sql`insert into timetable_versions (institution_id, campus_id, name, status, source, generation_status, params, created_by)
              values (${a.institutionId}, ${campusId}, ${input.name}, 'draft', ${input.from === 'live' ? 'live_copy' : 'manual'}, 'none',
                      ${JSON.stringify({ classIds: loaded.classIds })}::jsonb, ${a.userId}) returning id`,
        )
      ).rows[0]?.id as string;
      if (input.from === 'live' && loaded.classIds.length)
        await tx.execute(
          sql`insert into timetable_version_entries (institution_id, campus_id, version_id, class_id, day, period_id, subject_id, teacher_user_id, room_id)
              select institution_id, campus_id, ${id}, class_id, day, period_id, subject_id, teacher_user_id, room_id
              from timetable_entries where campus_id = ${campusId} and class_id in (${sql.join(
                loaded.classIds.map((c) => sql`${c}`),
                sql`, `,
              )})`,
        );
      await this.audit(tx, a, 'timetable.version_created', 'timetable_version', id, {
        from: input.from,
      });
      return { id };
    });
  }

  async setEntry(
    a: Actor,
    id: string,
    e: {
      classId: string;
      subjectId: string;
      day: number;
      periodId: string;
      teacherUserId?: string | null;
      roomId?: string | null;
    },
  ) {
    try {
      return await this.tenant(a, async (tx) => {
        const v = await this.load(tx, id, true);
        this.editable(v);
        const cls = (
          await tx.execute<{ campus_id: string }>(
            sql`select campus_id from classes where id = ${e.classId}`,
          )
        ).rows[0];
        if (!cls || cls.campus_id !== v.campus_id) throw new AppError('RESOURCE_NOT_FOUND');
        const p = (
          await tx.execute<{ is_break: boolean; campus_id: string | null }>(
            sql`select is_break, campus_id from timetable_periods where id = ${e.periodId}`,
          )
        ).rows[0];
        if (!p) throw new AppError('RESOURCE_NOT_FOUND');
        if (p.is_break) throw new AppError('TIMETABLE_BREAK_PERIOD');
        if (p.campus_id && p.campus_id !== v.campus_id)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'periodId', message: 'this period belongs to another campus than the class' },
          ]);
        await assertWorkingDay(tx, e.day);
        if (e.roomId) await assertRoomFits(tx, e.roomId, e.classId);
        // The teacher defaults to the class's teacher for that subject.
        let teacher = e.teacherUserId;
        if (teacher === undefined)
          teacher =
            (
              await tx.execute<{ teacher_user_id: string | null }>(
                sql`select teacher_user_id from class_subjects where class_id = ${e.classId} and subject_id = ${e.subjectId}`,
              )
            ).rows[0]?.teacher_user_id ?? null;
        await tx.execute(
          sql`delete from timetable_version_entries where version_id = ${id} and class_id = ${e.classId} and day = ${e.day} and period_id = ${e.periodId}`,
        );
        const row = (
          await tx.execute<{ id: string }>(
            sql`insert into timetable_version_entries (institution_id, campus_id, version_id, class_id, day, period_id, subject_id, teacher_user_id, room_id)
                values (${a.institutionId}, ${v.campus_id}, ${id}, ${e.classId}, ${e.day}, ${e.periodId}, ${e.subjectId}, ${teacher ?? null}, ${e.roomId ?? null})
                returning id`,
          )
        ).rows[0];
        await this.audit(tx, a, 'timetable.version_entry_set', 'timetable_version', id, {
          day: e.day,
          periodId: e.periodId,
        });
        return { id: row?.id as string, check: await this.checkIn(tx, id) };
      });
    } catch (err) {
      const code = SLOT_CONFLICTS[pgConstraint(err) as keyof typeof SLOT_CONFLICTS];
      if (code) throw new AppError(code);
      throw err;
    }
  }

  clearEntry(a: Actor, id: string, classId: string, day: number, periodId: string) {
    return this.tenant(a, async (tx) => {
      const v = await this.load(tx, id, true);
      this.editable(v);
      await tx.execute(
        sql`delete from timetable_version_entries where version_id = ${id} and class_id = ${classId} and day = ${day} and period_id = ${periodId}`,
      );
      await this.audit(tx, a, 'timetable.version_entry_cleared', 'timetable_version', id, {
        day,
        periodId,
      });
      return { check: await this.checkIn(tx, id) };
    });
  }

  remove(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const v = await this.load(tx, id, true);
      if (v.status === 'published' || v.status === 'archived')
        throw new AppError('TIMETABLE_VERSION_LOCKED');
      if (['queued', 'running'].includes(v.generation_status))
        throw new AppError('TIMETABLE_GENERATION_BUSY');
      await tx.execute(sql`delete from timetable_version_entries where version_id = ${id}`);
      await tx.execute(sql`delete from timetable_versions where id = ${id}`);
      await this.audit(tx, a, 'timetable.version_deleted', 'timetable_version', id, {
        name: v.name,
      });
    });
  }

  // ── approval and publication ─────────────────────────────────────────────
  /**
   * Sends a draft for approval (the shared approvals engine, kind `timetable_publish`). When the
   * institute switched approval off for this kind, or nobody else could ever approve it (a single
   * administrator), the version is published straight away instead of waiting for no one.
   */
  submit(a: ApprovalActor, id: string) {
    return this.tenant(a, async (tx) => {
      const v = await this.load(tx, id, true);
      this.editable(v);
      const c = await this.checkIn(tx, id);
      if (c.hard.length)
        throw new AppError('TIMETABLE_PUBLISH_BLOCKED', { problems: c.hard.slice(0, 20) });
      const info = (
        await tx.execute<{ lessons: number; campus: string }>(
          sql`select (select count(*)::int from timetable_version_entries where version_id = ${id}) as lessons, c.name as campus
              from campuses c where c.id = ${v.campus_id}`,
        )
      ).rows[0];
      if (!info?.lessons)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'id', message: 'the version has no lessons' },
        ]);
      if (await this.nobodyElseCanDecide(tx, a, v.campus_id)) {
        await publishVersion(tx, a, v, { direct: true });
        return {
          status: 'published',
          missing: c.missing.length,
          approvalRequestId: null as string | null,
        };
      }
      const req = await requestApproval(tx, a, {
        kind: PUBLISH_KIND,
        subjectId: id,
        campusId: v.campus_id,
        summary:
          `Publish timetable "${v.name}" for ${info.campus}: ${info.lessons} lessons${c.missing.length ? `, ${c.missing.length} required lessons missing` : ''}`.slice(
            0,
            300,
          ),
      });
      await tx.execute(
        sql`update timetable_versions set status = 'submitted', submitted_by = ${a.userId}, submitted_at = now(),
              approval_request_id = ${req.id}, decided_by = null, decided_at = null, decision_note = null
            where id = ${id}`,
      );
      await this.audit(tx, a, 'timetable.version_submitted', 'timetable_version', id);
      return {
        status: 'submitted',
        missing: c.missing.length,
        approvalRequestId: req.id as string | null,
      };
    });
  }

  /** True when approval is off for timetables, or no one but the requester holds a step's permission. */
  private async nobodyElseCanDecide(tx: Tx, a: Actor, campusId: string): Promise<boolean> {
    if (!(await isApprovalRequired(tx, PUBLISH_KIND))) return true;
    const policy = await effectivePolicy(tx, PUBLISH_KIND);
    for (const step of policy.steps) {
      const others = (await holdersOf(tx, step.permission, campusId)).filter((u) => u !== a.userId);
      if (others.length === 0) return true;
    }
    return false;
  }

  /** The submitter takes a version back before anyone decided (cancels its approval request). */
  withdraw(a: ApprovalActor, id: string) {
    return this.tenant(a, async (tx) => {
      const v = await this.load(tx, id, true);
      if (v.status !== 'submitted') throw new AppError('TIMETABLE_VERSION_LOCKED');
      if (v.approval_request_id)
        await cancelApproval(tx, a, v.approval_request_id, 'Taken back by the sender');
      else await reopenVersion(tx, a, id, { rejected: false });
    });
  }
}
