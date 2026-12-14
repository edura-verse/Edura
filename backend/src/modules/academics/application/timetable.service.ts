import { Inject, Injectable } from '@nestjs/common';
import { eq, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { subjects, timetableEntries, timetablePeriods } from '../infrastructure/schema.js';
import {
  assertRoomFits,
  assertWorkingDay,
  workingDaysOf,
} from '../timetable-gen/application/rules.js';

const hm = (t: string) => t.slice(0, 5);
const CONFLICTS = {
  timetable_class_slot: 'TIMETABLE_CLASS_CONFLICT',
  timetable_teacher_slot: 'TIMETABLE_TEACHER_CONFLICT',
  timetable_room_slot: 'TIMETABLE_ROOM_CONFLICT',
  // os-s7: the same teacher at overlapping CLOCK times (campuses have their own period ids)
  timetable_teacher_clock: 'TIMETABLE_TEACHER_CONFLICT',
} as const;

@Injectable()
export class TimetableService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** The institute's working days: what the timetable grid shows and what a lesson may be placed on. */
  workingDays(a: Actor) {
    return this.tenant(a, (tx) => workingDaysOf(tx));
  }

  listPeriods(a: Actor) {
    return this.tenant(a, async (tx) =>
      (await tx.select().from(timetablePeriods).orderBy(timetablePeriods.periodNo)).map((p) => ({
        id: p.id,
        campusId: p.campusId,
        periodNo: p.periodNo,
        name: p.name,
        startsAt: hm(p.startsAt),
        endsAt: hm(p.endsAt),
        isBreak: p.isBreak,
        minutes: Math.round(
          (Date.parse(`1970-01-01T${p.endsAt}Z`) - Date.parse(`1970-01-01T${p.startsAt}Z`)) / 60000,
        ),
      })),
    );
  }

  /** Periods must not overlap in time, or "one class per slot" would not mean one class at a time. */
  createPeriod(
    a: Actor,
    input: { periodNo: number; name: string; startsAt: string; endsAt: string; isBreak?: boolean },
  ) {
    return this.tenant(a, async (tx) => {
      // Overlaps count within one day plan only: a campus's own periods and the shared ones (no
      // campus). Two campuses may run Period 1 at the same time.
      const campus = 'campusId' in a.campus ? a.campus.campusId : null;
      const clash = await tx.execute(
        sql`select 1 from timetable_periods where starts_at < ${input.endsAt}::time and ends_at > ${input.startsAt}::time
            and (${campus}::uuid is null or campus_id is null or campus_id = ${campus}::uuid)`,
      );
      if (clash.rows.length) throw new AppError('ACADEMICS_PERIOD_OVERLAP');
      const [row] = await tx
        .insert(timetablePeriods)
        .values({ institutionId: a.institutionId, ...input, isBreak: input.isBreak ?? false })
        .returning({ id: timetablePeriods.id });
      await this.audit(tx, a, 'timetable.period_created', 'timetable_period', row?.id);
      return { id: row?.id as string };
    });
  }

  deletePeriod(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [gone] = await tx
        .delete(timetablePeriods)
        .where(eq(timetablePeriods.id, id))
        .returning({ name: timetablePeriods.name }); // FK blocks it while lessons use it
      await this.audit(tx, a, 'timetable.period_deleted', 'timetable_period', id, {
        name: gone?.name,
      });
    });
  }

  /** Place (or replace) the lesson of one class in one slot. The database enforces the conflict rules. */
  async setEntry(
    a: Actor,
    raw: {
      /** A course gives the class, the subject (by the course's name) and the default teacher. */
      courseId?: string;
      classId?: string;
      subjectId?: string;
      day: number;
      periodId: string;
      teacherUserId?: string | null;
      roomId?: string | null;
    },
  ) {
    try {
      return await this.tenant(a, async (tx) => {
        const input = await this.resolveLesson(tx, a.institutionId, raw);
        const [p] = await tx
          .select({ isBreak: timetablePeriods.isBreak, campusId: timetablePeriods.campusId })
          .from(timetablePeriods)
          .where(eq(timetablePeriods.id, input.periodId));
        if (!p) throw new AppError('RESOURCE_NOT_FOUND');
        if (p.isBreak) throw new AppError('TIMETABLE_BREAK_PERIOD');
        // os-s7: a lesson only goes on a working day, and in a room that seats the class.
        await assertWorkingDay(tx, input.day);
        if (input.roomId) await assertRoomFits(tx, input.roomId, input.classId);
        // A period shared by every campus fits any class; a campus's own period only its classes.
        if (p.campusId && p.campusId !== input.campusId)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'periodId', message: 'this period belongs to another campus than the class' },
          ]);
        await tx
          .delete(timetableEntries)
          .where(
            sql`class_id = ${input.classId} and day = ${input.day} and period_id = ${input.periodId}`,
          );
        const [row] = await tx
          .insert(timetableEntries)
          .values({
            institutionId: a.institutionId,
            campusId: input.campusId,
            classId: input.classId,
            day: input.day,
            periodId: input.periodId,
            subjectId: input.subjectId,
            teacherUserId: input.teacherUserId ?? null,
            roomId: input.roomId ?? null,
          })
          .returning({ id: timetableEntries.id });
        // Teachers are assigned to courses here, in the timetable: the course records who teaches
        // it, which is what gives that teacher the course and shows "Taught by" to students.
        // ponytail: one teacher per course (the latest lesson's); a per-lesson list if courses
        // are ever split between teachers.
        if (raw.courseId && input.teacherUserId)
          await tx.execute(
            sql`update courses set teacher_user_id = ${input.teacherUserId} where id = ${raw.courseId}`,
          );
        await this.audit(tx, a, 'timetable.entry_set', 'class', input.classId, {
          day: input.day,
          periodId: input.periodId,
        });
        return { id: row?.id as string };
      });
    } catch (e) {
      const code = CONFLICTS[pgConstraint(e) as keyof typeof CONFLICTS];
      if (code) throw new AppError(code);
      throw e;
    }
  }

  /**
   * Works out the lesson's class, subject, teacher and campus. With a course: its class, a subject
   * of the same name (made in the course's campus if the school has none yet) and its teacher
   * unless another is chosen. The campus always comes from the class, so a lesson saved at
   * organization level still lands in the right campus.
   */
  private async resolveLesson(
    tx: Tx,
    institutionId: string,
    input: {
      courseId?: string;
      classId?: string;
      subjectId?: string;
      day: number;
      periodId: string;
      teacherUserId?: string | null;
      roomId?: string | null;
    },
  ) {
    let { classId, subjectId, teacherUserId } = input;
    if (input.courseId) {
      const [c] = (
        await tx.execute<{
          name: string;
          code: string | null;
          class_id: string | null;
          campus_id: string;
          teacher_user_id: string | null;
        }>(
          sql`select name, code, class_id, campus_id, teacher_user_id from courses where id = ${input.courseId}`,
        )
      ).rows;
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      if (!c.class_id)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'courseId', message: 'give this course a class first' },
        ]);
      classId = c.class_id;
      if (teacherUserId === undefined) teacherUserId = c.teacher_user_id;
      const [found] = (
        await tx.execute<{ id: string }>(sql`
          select id from subjects where lower(name) = lower(${c.name})
            and (campus_id = ${c.campus_id} or campus_id is null)
          order by campus_id nulls last limit 1`)
      ).rows;
      subjectId =
        found?.id ??
        (
          await tx
            .insert(subjects)
            .values({
              institutionId,
              campusId: c.campus_id,
              name: c.name,
              code: c.code,
            })
            .returning({ id: subjects.id })
        )[0]?.id;
    }
    if (!classId || !subjectId) throw new AppError('VALIDATION_FAILED');
    const [cls] = (
      await tx.execute<{ campus_id: string }>(
        sql`select campus_id from classes where id = ${classId}`,
      )
    ).rows;
    if (!cls) throw new AppError('RESOURCE_NOT_FOUND');
    return { ...input, classId, subjectId, teacherUserId, campusId: cls.campus_id };
  }

  clearEntry(a: Actor, classId: string, day: number, periodId: string) {
    return this.tenant(a, async (tx) => {
      await tx
        .delete(timetableEntries)
        .where(sql`class_id = ${classId} and day = ${day} and period_id = ${periodId}`);
      await this.audit(tx, a, 'timetable.entry_cleared', 'class', classId, { day, periodId });
    });
  }

  /**
   * Timetable grid for a class, a teacher, a room, or one student (via their current class).
   * Filters given together all apply: class + teacher + room is that class's lessons with that
   * teacher in that room. No filter at all shows nothing.
   */
  view(
    a: Actor,
    by: { classId?: string; teacherUserId?: string; roomId?: string; studentUserId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const conds = [
        by.classId && sql`e.class_id = ${by.classId}`,
        by.teacherUserId && sql`e.teacher_user_id = ${by.teacherUserId}`,
        by.roomId && sql`e.room_id = ${by.roomId}`,
        by.studentUserId &&
          sql`e.class_id in (select ce.class_id from class_enrolments ce join academic_sessions x on x.id = ce.session_id and x.is_current
                where ce.student_user_id = ${by.studentUserId} and ce.status = 'enrolled')`,
      ].filter((c): c is SQL => Boolean(c));
      const where = conds.length ? sql.join(conds, sql` and `) : sql`false`;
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
        period_name: string | null; // os-s7: clock times for clients that cannot read the period list
        starts_at: string | null;
        ends_at: string | null;
      }>(sql`
        select e.class_id, c.name as class_name, e.day, e.period_id, e.subject_id, s.name as subject,
               e.teacher_user_id as teacher_id, u.display_name as teacher, e.room_id, r.name as room,
               p.name as period_name, p.starts_at::text as starts_at, p.ends_at::text as ends_at
        from timetable_entries e
        join classes c on c.id = e.class_id join subjects s on s.id = e.subject_id
        left join users u on u.id = e.teacher_user_id left join rooms r on r.id = e.room_id
        left join timetable_periods p on p.id = e.period_id
        where ${where}
        order by e.day, p.starts_at`);
      return r.rows.map((x) => ({
        classId: x.class_id,
        className: x.class_name,
        day: x.day,
        periodId: x.period_id,
        subjectId: x.subject_id,
        subject: x.subject,
        teacherUserId: x.teacher_id,
        teacher: x.teacher,
        roomId: x.room_id,
        room: x.room,
        periodName: x.period_name,
        startsAt: x.starts_at?.slice(0, 5) ?? null,
        endsAt: x.ends_at?.slice(0, 5) ?? null,
      }));
    });
  }
}
