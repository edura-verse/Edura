import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { timetableEntries, timetablePeriods } from '../infrastructure/schema.js';

const hm = (t: string) => t.slice(0, 5);
const CONFLICTS = {
  timetable_class_slot: 'TIMETABLE_CLASS_CONFLICT',
  timetable_teacher_slot: 'TIMETABLE_TEACHER_CONFLICT',
  timetable_room_slot: 'TIMETABLE_ROOM_CONFLICT',
} as const;

@Injectable()
export class TimetableService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  listPeriods(a: Actor) {
    return this.tenant(a, async (tx) =>
      (await tx.select().from(timetablePeriods).orderBy(timetablePeriods.periodNo)).map((p) => ({
        id: p.id,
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
      const clash = await tx.execute(
        sql`select 1 from timetable_periods where starts_at < ${input.endsAt}::time and ends_at > ${input.startsAt}::time`,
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
      await tx.delete(timetablePeriods).where(eq(timetablePeriods.id, id)); // FK blocks it while lessons use it
      await this.audit(tx, a, 'timetable.period_deleted', 'timetable_period', id);
    });
  }

  /** Place (or replace) the lesson of one class in one slot. The database enforces the conflict rules. */
  async setEntry(
    a: Actor,
    input: {
      classId: string;
      day: number;
      periodId: string;
      subjectId: string;
      teacherUserId?: string | null;
      roomId?: string | null;
    },
  ) {
    try {
      return await this.tenant(a, async (tx) => {
        const [p] = await tx
          .select({ isBreak: timetablePeriods.isBreak })
          .from(timetablePeriods)
          .where(eq(timetablePeriods.id, input.periodId));
        if (!p) throw new AppError('RESOURCE_NOT_FOUND');
        if (p.isBreak) throw new AppError('TIMETABLE_BREAK_PERIOD');
        await tx
          .delete(timetableEntries)
          .where(
            sql`class_id = ${input.classId} and day = ${input.day} and period_id = ${input.periodId}`,
          );
        const [row] = await tx
          .insert(timetableEntries)
          .values({
            institutionId: a.institutionId,
            ...input,
            teacherUserId: input.teacherUserId ?? null,
            roomId: input.roomId ?? null,
          })
          .returning({ id: timetableEntries.id });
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

  clearEntry(a: Actor, classId: string, day: number, periodId: string) {
    return this.tenant(a, async (tx) => {
      await tx
        .delete(timetableEntries)
        .where(sql`class_id = ${classId} and day = ${day} and period_id = ${periodId}`);
      await this.audit(tx, a, 'timetable.entry_cleared', 'class', classId, { day, periodId });
    });
  }

  /** Timetable grid for a class, a teacher, a room, or one student (via their current class). */
  view(
    a: Actor,
    by: { classId?: string; teacherUserId?: string; roomId?: string; studentUserId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const where = by.classId
        ? sql`e.class_id = ${by.classId}`
        : by.teacherUserId
          ? sql`e.teacher_user_id = ${by.teacherUserId}`
          : by.roomId
            ? sql`e.room_id = ${by.roomId}`
            : by.studentUserId
              ? sql`e.class_id in (select ce.class_id from class_enrolments ce join academic_sessions x on x.id = ce.session_id and x.is_current
                    where ce.student_user_id = ${by.studentUserId} and ce.status = 'enrolled')`
              : sql`false`;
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
      }>(sql`
        select e.class_id, c.name as class_name, e.day, e.period_id, e.subject_id, s.name as subject,
               e.teacher_user_id as teacher_id, u.display_name as teacher, e.room_id, r.name as room
        from timetable_entries e
        join classes c on c.id = e.class_id join subjects s on s.id = e.subject_id
        left join users u on u.id = e.teacher_user_id left join rooms r on r.id = e.room_id
        where ${where}`);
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
      }));
    });
  }
}
