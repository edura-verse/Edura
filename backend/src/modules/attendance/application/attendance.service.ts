import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { assertCourse, type Scope } from '../../courses/application/courses.service.js';
import { attendance } from '../infrastructure/schema.js';
import { percent, registerLesson, saveRegister } from './daily-attendance.service.js';

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'leave';

const inList = (ids: string[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

@Injectable()
export class AttendanceService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(s: Scope, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(s), fn);
  }

  /** The class list for one day, with anything already marked. */
  sheet(s: Scope, courseId: string, date: string) {
    return this.tenant(s, async (tx) => {
      const c = await assertCourse(tx, s, courseId);
      const r = await tx.execute<{
        student_user_id: string;
        name: string;
        status: AttendanceStatus | null;
      }>(sql`
        select e.student_user_id, u.display_name as name, a.status
        from enrollments e
        join users u on u.id = e.student_user_id
        left join attendance a on a.course_id = e.course_id and a.student_user_id = e.student_user_id and a.on_date = ${date}::date
        where e.course_id = ${courseId} order by u.display_name`);
      return {
        course: { id: c.id, name: c.name },
        date,
        /** Why saving this lesson also fills the class's daily register; null when it does not. */
        dailyRegister: (await registerLesson(tx, courseId, date))?.via ?? null,
        students: r.rows.map((x) => ({
          studentUserId: x.student_user_id,
          name: x.name,
          status: x.status,
        })),
      };
    });
  }

  mark(
    s: Scope,
    input: {
      courseId: string;
      date: string;
      marks: { studentUserId: string; status: AttendanceStatus }[];
    },
  ) {
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, input.courseId);
      const today = (
        await tx.execute<{ d: string }>(
          sql`select (now() at time zone 'Asia/Karachi')::date::text as d`,
        )
      ).rows[0]?.d;
      if (today && input.date > today) throw new AppError('ATTENDANCE_DATE_IN_FUTURE');
      const enrolled = new Set(
        (
          await tx.execute<{ student_user_id: string }>(
            sql`select student_user_id from enrollments where course_id = ${input.courseId}`,
          )
        ).rows.map((r) => r.student_user_id),
      );
      if (input.marks.some((m) => !enrolled.has(m.studentUserId))) {
        throw new AppError('VALIDATION_FAILED', [
          { path: 'marks', message: 'student not in this course' },
        ]);
      }
      if (input.marks.length) {
        await tx
          .insert(attendance)
          .values(
            input.marks.map((m) => ({
              institutionId: s.institutionId,
              courseId: input.courseId,
              studentUserId: m.studentUserId,
              onDate: input.date,
              status: m.status,
              markedBy: s.userId,
            })),
          )
          .onConflictDoUpdate({
            target: [attendance.courseId, attendance.studentUserId, attendance.onDate],
            set: {
              status: sql`excluded.status`,
              markedBy: sql`excluded.marked_by`,
              markedAt: sql`now()`,
            },
          });
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'attendance.marked',
        entityType: 'course',
        entityId: input.courseId,
        meta: { date: input.date, count: input.marks.length },
      });
      // The class teacher's lesson, else the first lesson of the day, is the daily attendance too.
      const classId = (await registerLesson(tx, input.courseId, input.date))?.classId;
      const daily =
        classId &&
        (await saveRegister(
          tx,
          { ...s, admin: s.all },
          { classId, date: input.date, marks: input.marks },
          input.courseId,
        ));
      return { saved: input.marks.length, dailyRegister: Boolean(daily) };
    });
  }

  summary(s: Scope, courseId: string) {
    return this.tenant(s, async (tx) => {
      const c = await assertCourse(tx, s, courseId);
      const rows = await this.counts(tx, sql`e.course_id = ${courseId}`);
      return { course: { id: c.id, name: c.name }, students: rows };
    });
  }

  /** Student-side: attendance per course for the given students. */
  forStudents(s: Scope, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    return this.tenant(s, (tx) =>
      this.counts(tx, sql`e.student_user_id in (${inList(studentIds)})`),
    );
  }

  private async counts(tx: Tx, where: ReturnType<typeof sql>) {
    const r = await tx.execute<{
      student_user_id: string;
      name: string;
      course_id: string;
      course: string;
      present: number;
      absent: number;
      late: number;
      leave: number;
      total: number;
    }>(sql`
      select e.student_user_id, u.display_name as name, c.id as course_id, c.name as course,
        count(a.*) filter (where a.status = 'present')::int as present,
        count(a.*) filter (where a.status = 'absent')::int as absent,
        count(a.*) filter (where a.status = 'late')::int as late,
        count(a.*) filter (where a.status = 'leave')::int as leave,
        count(a.*)::int as total
      from enrollments e
      join users u on u.id = e.student_user_id
      join courses c on c.id = e.course_id
      left join attendance a on a.course_id = e.course_id and a.student_user_id = e.student_user_id
      where ${where}
      group by e.student_user_id, u.display_name, c.id, c.name
      order by u.display_name, c.name`);
    return r.rows.map((x) => ({
      studentUserId: x.student_user_id,
      name: x.name,
      courseId: x.course_id,
      course: x.course,
      present: x.present,
      absent: x.absent,
      late: x.late,
      leave: x.leave,
      total: x.total,
      percent: percent(x.present, x.late, x.total),
    }));
  }
}
