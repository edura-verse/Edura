import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../../platform/authz/actor.js';
import { Db } from '../../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../../platform/db/tenant-service.js';
import { AppError } from '../../../../platform/errors/app-error.js';
import { assertRoomFits, assertWorkingDay, workingDaysOf } from './rules.js';

export type RoomTypeName = 'classroom' | 'lab' | 'computer' | 'hall';

export interface RequirementPatch {
  classId: string;
  subjectId: string;
  periodsPerWeek?: number;
  needsRoomType?: RoomTypeName | null;
  allowDouble?: boolean;
}
export interface AvailabilityCell {
  day: number;
  periodId: string;
  kind: 'unavailable' | 'preferred';
}
export interface LimitsInput {
  maxPerDay: number | null;
  maxPerWeek: number | null;
  maxConsecutive: number | null;
}

/** The inputs the generator needs, kept by the people who run the timetable (Scheduling Setup). */
@Injectable()
export class SchedulingService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** The campus a call works in: the session's campus, or the one picked in an organization-level form. */
  private campusOf(a: Actor): string {
    if ('campusId' in a.campus) return a.campus.campusId;
    throw new AppError('VALIDATION_FAILED', [{ path: 'campusId', message: 'choose a campus' }]);
  }

  /** Everything the Scheduling Setup page shows for one campus. */
  getSetup(a: Actor) {
    const campusId = this.campusOf(a);
    return this.tenant(a, async (tx) => {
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
        periodNo: p.period_no,
        name: p.name,
        startsAt: p.starts_at.slice(0, 5),
        endsAt: p.ends_at.slice(0, 5),
        isBreak: p.is_break,
      }));

      const classRows = (
        await tx.execute<{
          id: string;
          name: string;
          section: string | null;
          size: number | null;
        }>(sql`
          select c.id, c.name, sec.name as section,
                 coalesce(nullif((select count(*)::int from class_enrolments ce
                                  where ce.class_id = c.id and ce.status = 'enrolled'), 0), c.capacity) as size
          from classes c left join sections sec on sec.id = c.section_id
          where c.campus_id = ${campusId}
            and (c.session_id is null or c.session_id in
                 (select id from academic_sessions where is_current and (campus_id = ${campusId} or campus_id is null)))
          order by c.name, sec.name`)
      ).rows;
      const subjectRows = (
        await tx.execute<{
          class_id: string;
          subject_id: string;
          subject: string;
          teacher_user_id: string | null;
          teacher: string | null;
          periods_per_week: number;
          needs_room_type: string | null;
          allow_double: boolean;
        }>(sql`
          select cs.class_id, cs.subject_id, s.name as subject, cs.teacher_user_id, u.display_name as teacher,
                 cs.periods_per_week, cs.needs_room_type, cs.allow_double
          from class_subjects cs join subjects s on s.id = cs.subject_id
          left join users u on u.id = cs.teacher_user_id
          where cs.campus_id = ${campusId} order by s.name`)
      ).rows;
      const classes = classRows.map((c) => ({
        id: c.id,
        name: c.section ? `${c.name} (${c.section})` : c.name,
        size: c.size,
        subjects: subjectRows
          .filter((s) => s.class_id === c.id)
          .map((s) => ({
            subjectId: s.subject_id,
            subject: s.subject,
            teacherUserId: s.teacher_user_id,
            teacher: s.teacher,
            periodsPerWeek: s.periods_per_week,
            needsRoomType: s.needs_room_type,
            allowDouble: s.allow_double,
          })),
      }));

      const rooms = (
        await tx.execute<{ id: string; name: string; capacity: number | null; room_type: string }>(
          sql`select id, name, capacity, room_type from rooms where campus_id = ${campusId} order by name`,
        )
      ).rows.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, roomType: r.room_type }));

      const teacherRows = (
        await tx.execute<{
          user_id: string;
          name: string;
          max_per_day: number | null;
          max_per_week: number | null;
          max_consecutive: number | null;
        }>(sql`
          select distinct u.id as user_id, u.display_name as name, l.max_per_day, l.max_per_week, l.max_consecutive
          from users u
          join memberships m on m.user_id = u.id and m.status = 'active'
          join membership_roles mr on mr.membership_id = m.id
          join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
          left join teacher_load_limits l on l.staff_user_id = u.id and l.institution_id = m.institution_id
          where r.key = 'teacher' and (mr.campus_id is null or mr.campus_id = ${campusId})
          order by u.display_name`)
      ).rows;
      const avail = (
        await tx.execute<{ staff_user_id: string; day: number; period_id: string; kind: string }>(
          sql`select staff_user_id, day, period_id, kind from teacher_availability where campus_id = ${campusId}`,
        )
      ).rows;
      const teachers = teacherRows.map((t) => ({
        userId: t.user_id,
        name: t.name,
        limits: {
          maxPerDay: t.max_per_day,
          maxPerWeek: t.max_per_week,
          maxConsecutive: t.max_consecutive,
        },
        cells: avail
          .filter((x) => x.staff_user_id === t.user_id)
          .map((x) => ({ day: Number(x.day), periodId: x.period_id, kind: x.kind })),
      }));

      const fixed = (
        await tx.execute<{
          id: string;
          class_id: string;
          subject_id: string;
          subject: string;
          day: number;
          period_id: string;
          teacher_user_id: string | null;
          room_id: string | null;
        }>(sql`
          select f.id, f.class_id, f.subject_id, s.name as subject, f.day, f.period_id, f.teacher_user_id, f.room_id
          from fixed_lessons f join subjects s on s.id = f.subject_id
          where f.campus_id = ${campusId} order by f.day, f.period_id`)
      ).rows.map((f) => ({
        id: f.id,
        classId: f.class_id,
        subjectId: f.subject_id,
        subject: f.subject,
        day: Number(f.day),
        periodId: f.period_id,
        teacherUserId: f.teacher_user_id,
        roomId: f.room_id,
      }));

      return {
        campusId,
        workingDays: await workingDaysOf(tx),
        periods,
        classes,
        rooms,
        teachers,
        fixed,
      };
    });
  }

  /** Periods per week, room type and "doubles allowed" of a class's subjects, in one go. */
  setRequirements(a: Actor, rows: RequirementPatch[]) {
    return this.tenant(a, async (tx) => {
      for (const r of rows) {
        const patch: Record<string, unknown> = {};
        if (r.periodsPerWeek !== undefined) patch.periods_per_week = r.periodsPerWeek;
        if (r.needsRoomType !== undefined) patch.needs_room_type = r.needsRoomType;
        if (r.allowDouble !== undefined) patch.allow_double = r.allowDouble;
        const keys = Object.keys(patch);
        if (!keys.length) continue;
        const set = sql.join(
          keys.map((k) => sql`${sql.raw(k)} = ${patch[k]}`),
          sql`, `,
        );
        const done = await tx.execute(
          sql`update class_subjects set ${set} where class_id = ${r.classId} and subject_id = ${r.subjectId} returning 1`,
        );
        if (!done.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      }
      await this.audit(tx, a, 'timetable.requirements_set', 'class', undefined, {
        count: rows.length,
      });
      return { updated: rows.length };
    });
  }

  /** Replaces a teacher's marked hours (unavailable / preferred) on this campus's period plan. */
  setAvailability(a: Actor, staffUserId: string, cells: AvailabilityCell[]) {
    const campusId = this.campusOf(a);
    return this.tenant(a, async (tx) => {
      const days = await workingDaysOf(tx);
      for (const c of cells)
        if (!days.includes(c.day)) throw new AppError('TIMETABLE_NOT_WORKING_DAY');
      const ids = [...new Set(cells.map((c) => c.periodId))];
      if (ids.length) {
        const ok = (
          await tx.execute<{ id: string }>(
            sql`select id from timetable_periods where (campus_id = ${campusId} or campus_id is null)
                and is_break = false and id in (${sql.join(
                  ids.map((i) => sql`${i}`),
                  sql`, `,
                )})`,
          )
        ).rows.length;
        if (ok !== ids.length)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'cells', message: 'every period must be a teaching period of this campus' },
          ]);
      }
      await tx.execute(
        sql`delete from teacher_availability where staff_user_id = ${staffUserId} and campus_id = ${campusId}`,
      );
      for (const c of cells)
        await tx.execute(
          sql`insert into teacher_availability (institution_id, campus_id, staff_user_id, day, period_id, kind)
              values (${a.institutionId}, ${campusId}, ${staffUserId}, ${c.day}, ${c.periodId}, ${c.kind})
              on conflict (staff_user_id, day, period_id) do update set kind = excluded.kind`,
        );
      await this.audit(tx, a, 'timetable.availability_set', 'user', staffUserId, {
        cells: cells.length,
      });
    });
  }

  setLimits(a: Actor, staffUserId: string, l: LimitsInput) {
    return this.tenant(a, async (tx) => {
      if (l.maxPerDay === null && l.maxPerWeek === null && l.maxConsecutive === null)
        await tx.execute(sql`delete from teacher_load_limits where staff_user_id = ${staffUserId}`);
      else
        await tx.execute(
          sql`insert into teacher_load_limits (institution_id, staff_user_id, max_per_day, max_per_week, max_consecutive)
              values (${a.institutionId}, ${staffUserId}, ${l.maxPerDay}, ${l.maxPerWeek}, ${l.maxConsecutive})
              on conflict (institution_id, staff_user_id) do update
              set max_per_day = excluded.max_per_day, max_per_week = excluded.max_per_week,
                  max_consecutive = excluded.max_consecutive`,
        );
      await this.audit(tx, a, 'timetable.limits_set', 'user', staffUserId, { ...l });
    });
  }

  addFixed(
    a: Actor,
    f: {
      classId: string;
      subjectId: string;
      day: number;
      periodId: string;
      teacherUserId?: string | null;
      roomId?: string | null;
    },
  ) {
    const campusId = this.campusOf(a);
    return this.tenant(a, async (tx) => {
      await assertWorkingDay(tx, f.day);
      const p = (
        await tx.execute<{ is_break: boolean; campus_id: string | null }>(
          sql`select is_break, campus_id from timetable_periods where id = ${f.periodId}`,
        )
      ).rows[0];
      if (!p) throw new AppError('RESOURCE_NOT_FOUND');
      if (p.is_break) throw new AppError('TIMETABLE_BREAK_PERIOD');
      if (p.campus_id && p.campus_id !== campusId)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'periodId', message: 'this period belongs to another campus' },
        ]);
      const cls = (
        await tx.execute<{ campus_id: string }>(
          sql`select campus_id from classes where id = ${f.classId}`,
        )
      ).rows[0];
      if (!cls || cls.campus_id !== campusId) throw new AppError('RESOURCE_NOT_FOUND');
      if (f.roomId) await assertRoomFits(tx, f.roomId, f.classId);
      try {
        const row = (
          await tx.execute<{ id: string }>(
            sql`insert into fixed_lessons (institution_id, campus_id, class_id, subject_id, day, period_id, teacher_user_id, room_id)
                values (${a.institutionId}, ${campusId}, ${f.classId}, ${f.subjectId}, ${f.day}, ${f.periodId},
                        ${f.teacherUserId ?? null}, ${f.roomId ?? null}) returning id`,
          )
        ).rows[0];
        await this.audit(tx, a, 'timetable.fixed_added', 'class', f.classId, {
          day: f.day,
          periodId: f.periodId,
        });
        return { id: row?.id as string };
      } catch (e) {
        if (pgConstraint(e) === 'fixed_lessons_slot')
          throw new AppError('TIMETABLE_CLASS_CONFLICT');
        throw e;
      }
    });
  }

  removeFixed(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`delete from fixed_lessons where id = ${id} returning 1`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'timetable.fixed_removed', 'fixed_lesson', id);
    });
  }
}
