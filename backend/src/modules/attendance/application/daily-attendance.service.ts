import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { classYear, todayFor } from '../../academics/application/academics.service.js';
import {
  classAttendance,
  classAttendanceDays,
  staffAttendance,
} from '../../academics/infrastructure/schema.js';
import { absenceAlerts } from '../../communications/application/automations.js'; // os-s6
import { emitEvent } from '../../integrations/application/webhooks.js';
import { evaluatePhoneAlerts } from './phone-alerts.service.js';

export type Status = 'present' | 'absent' | 'late' | 'leave';

/** Share of days attended: present and late count as attended; no records means no percentage. */
export const percent = (present: number, late: number, total: number): number | null =>
  total ? Math.round(((present + late) / total) * 100) : null;
export interface DailyScope extends Actor {
  /** Administrators (academics:manage) may use any class and correct finalised days. */
  admin: boolean;
}

@Injectable()
export class DailyAttendanceService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /**
   * A teacher may take attendance for a class they are class teacher of, or teach a course in
   * (the class's courses list them as its teacher). Administrators may use any class.
   */
  private async assertClass(tx: Tx, s: DailyScope, classId: string) {
    const [c] = (
      await tx.execute<{ teaches: boolean }>(sql`
        select class_teacher_user_id = ${s.userId}
          or exists (select 1 from courses co where co.class_id = c.id and co.teacher_user_id = ${s.userId})
          as teaches
        from classes c where c.id = ${classId}`)
    ).rows;
    if (!c || (!s.admin && !c.teaches)) throw new AppError('RESOURCE_NOT_FOUND');
  }

  sheet(s: DailyScope, classId: string, date: string) {
    return this.tenant(s, async (tx) => {
      await this.assertClass(tx, s, classId);
      const sid = await classYear(tx, classId);
      const r = await tx.execute<{
        user_id: string;
        name: string;
        roll_no: string | null;
        status: Status | null;
      }>(sql`
        select e.student_user_id as user_id, u.display_name as name, e.roll_no, a.status
        from class_enrolments e join users u on u.id = e.student_user_id
        join students st on st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is null
        left join class_attendance a on a.class_id = e.class_id and a.student_user_id = e.student_user_id and a.on_date = ${date}::date
        where e.class_id = ${classId} and e.session_id = ${sid} and e.status = 'enrolled'
        order by nullif(regexp_replace(e.roll_no, '\\D', '', 'g'), '')::int nulls last, u.display_name`);
      const fin = await tx.execute(
        sql`select 1 from class_attendance_days where class_id = ${classId} and on_date = ${date}::date`,
      );
      return {
        date,
        finalized: fin.rows.length > 0,
        students: r.rows.map((x) => ({
          studentUserId: x.user_id,
          name: x.name,
          rollNo: x.roll_no,
          status: x.status,
        })),
      };
    });
  }

  /** Marks the register. A finalised day is locked for teachers; administrators can still correct it (audited). */
  mark(
    s: DailyScope,
    input: {
      classId: string;
      date: string;
      marks: { studentUserId: string; status: Status }[];
      finalize?: boolean;
    },
  ) {
    return this.tenant(s, async (tx) => {
      await this.assertClass(tx, s, input.classId);
      if (input.date > (await todayFor(tx))) throw new AppError('ATTENDANCE_DATE_IN_FUTURE');
      return (await saveRegister(tx, s, input)) as { saved: number; finalized: boolean };
    });
  }

  /** Per-student attendance for a class between two dates (monthly report when the range is a month). */
  report(s: DailyScope, classId: string, from: string, to: string) {
    return this.tenant(s, async (tx) => {
      await this.assertClass(tx, s, classId);
      const sid = await classYear(tx, classId);
      const r = await tx.execute<{
        user_id: string;
        name: string;
        present: number;
        absent: number;
        late: number;
        leave: number;
      }>(sql`
        select e.student_user_id as user_id, u.display_name as name,
          count(*) filter (where a.status = 'present')::int as present, count(*) filter (where a.status = 'absent')::int as absent,
          count(*) filter (where a.status = 'late')::int as late, count(*) filter (where a.status = 'leave')::int as leave
        from class_enrolments e join users u on u.id = e.student_user_id
        left join class_attendance a on a.class_id = e.class_id and a.student_user_id = e.student_user_id and a.on_date between ${from}::date and ${to}::date
        where e.class_id = ${classId} and e.session_id = ${sid}
        group by 1, 2 order by 2`);
      return r.rows.map((x) => ({
        studentUserId: x.user_id,
        name: x.name,
        present: x.present,
        absent: x.absent,
        late: x.late,
        leave: x.leave,
        percent: percent(x.present, x.late, x.present + x.absent + x.late + x.leave),
      }));
    });
  }

  /** A student's own daily attendance, for the student and their guardians. */
  forStudents(a: Actor, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          student_user_id: string;
          student_name: string;
          present: number;
          absent: number;
          late: number;
          leave: number;
        }>(sql`
          select a.student_user_id, u.display_name as student_name,
            count(*) filter (where a.status = 'present')::int as present, count(*) filter (where a.status = 'absent')::int as absent,
            count(*) filter (where a.status = 'late')::int as late, count(*) filter (where a.status = 'leave')::int as leave
          from class_attendance a join users u on u.id = a.student_user_id
          where (not exists (select 1 from academic_sessions y where y.is_current)
                 or a.on_date between (select y.starts_on from academic_sessions y where y.is_current order by y.campus_id nulls last limit 1)
                                  and (select y.ends_on from academic_sessions y where y.is_current order by y.campus_id nulls last limit 1))
            and a.student_user_id in (${sql.join(
              studentIds.map((i) => sql`${i}`),
              sql`, `,
            )}) group by 1, 2 order by 2`)
      ).rows.map((x) => ({
        studentUserId: x.student_user_id,
        studentName: x.student_name,
        present: x.present,
        absent: x.absent,
        late: x.late,
        leave: x.leave,
        percent: percent(x.present, x.late, x.present + x.absent + x.late + x.leave),
      })),
    );
  }

  // ── Staff attendance ───────────────────────────────────────────────────
  /** Self check-in/out for the caller. */
  checkIn(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      await tx.execute(sql`
        insert into staff_attendance (institution_id, user_id, on_date, status, check_in, recorded_by)
        values (${a.institutionId}, ${a.userId}, ${today}::date, 'present', now(), ${a.userId})
        on conflict (user_id, on_date) do update set check_in = coalesce(staff_attendance.check_in, now()), status = case when staff_attendance.status = 'absent' then 'present' else staff_attendance.status end`);
      await this.audit(tx, a, 'staff_attendance.check_in', 'staff_attendance', a.userId);
      return { date: today };
    });
  }

  checkOut(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const r = await tx.execute(
        sql`update staff_attendance set check_out = now() where user_id = ${a.userId} and on_date = ${today}::date and check_in is not null`,
      );
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'staff_attendance.check_out', 'staff_attendance', a.userId);
    });
  }

  /** An administrator records a day for a staff member (absent, leave, late, or a correction). */
  record(a: Actor, input: { userId: string; date: string; status: Status }) {
    return this.tenant(a, async (tx) => {
      await tx
        .insert(staffAttendance)
        .values({
          institutionId: a.institutionId,
          userId: input.userId,
          onDate: input.date,
          status: input.status,
          recordedBy: a.userId,
        })
        .onConflictDoUpdate({
          target: [staffAttendance.userId, staffAttendance.onDate],
          set: { status: input.status, recordedBy: a.userId },
        });
      await this.audit(tx, a, 'staff_attendance.recorded', 'staff_attendance', input.userId, {
        date: input.date,
        status: input.status,
      });
    });
  }

  /**
   * One row per staff member for a month: counts, hours worked, minutes late and school days with
   * no record up to today ("not checked in"; school day = working day that is not a published
   * holiday). Computed when read: no nightly job. `onlyUserId` limits it to self.
   */
  staffMonth(a: Actor, month: string, onlyUserId?: string) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const first = `${month}-01`;
      return (
        await tx.execute<{
          user_id: string;
          name: string;
          present: number;
          absent: number;
          late: number;
          leave: number;
          hours: string;
          minutes_late: number;
          not_checked_in: number;
        }>(sql`
          with days as (
            select d::date as d from generate_series(${first}::date,
              least((${first}::date + interval '1 month' - interval '1 day')::date, ${today}::date), interval '1 day') d
            where extract(isodow from d)::int = any(coalesce((select working_days from institution_settings limit 1), '{1,2,3,4,5,6}'))
              and not exists (select 1 from calendar_events e where e.category = 'holiday' and e.status = 'published'
                              and d::date between e.starts_on and e.ends_on)
          ),
          staff as (
            select m.user_id from memberships m
            where m.status = 'active' and ${memberInScope('m')}
              and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                          where mr.membership_id = m.id and r.key not in ('student', 'guardian'))
            union select user_id from staff_attendance where to_char(on_date, 'YYYY-MM') = ${month}
          )
          select u.id as user_id, u.display_name as name,
            count(s.*) filter (where s.status = 'present')::int as present, count(s.*) filter (where s.status = 'absent')::int as absent,
            count(s.*) filter (where s.status = 'late')::int as late, count(s.*) filter (where s.status = 'leave')::int as leave,
            coalesce(round(sum(extract(epoch from (s.check_out - s.check_in)) / 3600)::numeric, 2), 0)::text as hours,
            coalesce(sum(s.minutes_late), 0)::int as minutes_late,
            (select count(*) from days where not exists (
               select 1 from staff_attendance x where x.user_id = u.id and x.on_date = days.d))::int as not_checked_in
          from staff join users u on u.id = staff.user_id
          left join staff_attendance s on s.user_id = u.id and to_char(s.on_date, 'YYYY-MM') = ${month}
          ${onlyUserId ? sql`where u.id = ${onlyUserId}` : sql``}
          group by 1, 2 order by 2`)
      ).rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        present: x.present,
        absent: x.absent,
        late: x.late,
        leave: x.leave,
        hours: Number(x.hours),
        minutesLate: x.minutes_late,
        notCheckedIn: x.not_checked_in,
      }));
    });
  }

  /** Today's record for the caller (drives the check-in button). */
  myToday(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const [r] = (
        await tx.execute<{ status: string; check_in: string | null; check_out: string | null }>(sql`
        select status, check_in::text, check_out::text from staff_attendance where user_id = ${a.userId} and on_date = ${today}::date`)
      ).rows;
      return {
        date: today,
        status: r?.status ?? null,
        checkIn: r?.check_in ?? null,
        checkOut: r?.check_out ?? null,
      };
    });
  }
}

/**
 * Saves a class register inside the caller's transaction: marks, phone alerts, finalising, guardian
 * absence notices, audit and webhook. The caller has already checked the class and the date.
 * `fromCourseId`: the copy made when the lesson that fills the class's register is marked (course
 * attendance, see registerLesson). It never touches a finalised day (returns null) and skips students not in the class.
 */
export async function saveRegister(
  tx: Tx,
  s: DailyScope,
  input: {
    classId: string;
    date: string;
    marks: { studentUserId: string; status: Status }[];
    finalize?: boolean;
  },
  fromCourseId?: string,
) {
  const fin =
    (
      await tx.execute(
        sql`select 1 from class_attendance_days where class_id = ${input.classId} and on_date = ${input.date}::date`,
      )
    ).rows.length > 0;
  if (fin && fromCourseId) return null;
  if (fin && !s.admin) throw new AppError('ATTENDANCE_FINALIZED');
  const sid = await classYear(tx, input.classId);
  const enrolled = new Set(
    (
      await tx.execute<{ student_user_id: string }>(sql`
      select e.student_user_id from class_enrolments e
      join students st on st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is null
      where e.class_id = ${input.classId} and e.session_id = ${sid} and e.status = 'enrolled'`)
    ).rows.map((r) => r.student_user_id),
  );
  const inClass = (m: { studentUserId: string }) => enrolled.has(m.studentUserId);
  if (!fromCourseId && !input.marks.every(inClass)) throw new AppError('STUDENT_NOT_IN_CLASS');
  const marks = input.marks.filter(inClass);
  if (fromCourseId && !marks.length) return null;
  const prevAbsent = new Set(
    (
      await tx.execute<{ student_user_id: string }>(
        sql`select student_user_id from class_attendance where class_id = ${input.classId} and on_date = ${input.date}::date and status = 'absent'`,
      )
    ).rows.map((r) => r.student_user_id),
  );
  if (marks.length) {
    await tx
      .insert(classAttendance)
      .values(
        marks.map((m) => ({
          institutionId: s.institutionId,
          classId: input.classId,
          studentUserId: m.studentUserId,
          onDate: input.date,
          status: m.status,
          markedBy: s.userId,
        })),
      )
      .onConflictDoUpdate({
        target: [classAttendance.classId, classAttendance.studentUserId, classAttendance.onDate],
        set: {
          status: sql`excluded.status`,
          markedBy: sql`excluded.marked_by`,
          markedAt: sql`now()`,
        },
      });
  }
  // Phone alerts: marking a student present or late today can complete a waiting alert.
  if (input.date === (await todayFor(tx)))
    await evaluatePhoneAlerts(
      tx,
      s.institutionId,
      marks
        .filter((m) => m.status === 'present' || m.status === 'late')
        .map((m) => m.studentUserId),
    );
  if (input.finalize && !fin) {
    await tx.insert(classAttendanceDays).values({
      institutionId: s.institutionId,
      classId: input.classId,
      onDate: input.date,
      finalizedBy: s.userId,
    });
  }
  // Guardians hear about new absences straight away (in-app; other channels need a provider).
  const absent = marks
    .filter((m) => m.status === 'absent' && !prevAbsent.has(m.studentUserId))
    .map((m) => m.studentUserId);
  if (absent.length && !fin) {
    const names = new Map(
      (
        await tx.execute<{ id: string; name: string }>(
          sql`select id, display_name as name from users where id in (${sql.join(
            absent.map((i) => sql`${i}`),
            sql`, `,
          )})`,
        )
      ).rows.map((r) => [r.id, r.name]),
    );
    // In-app at once; the outside channels the institute chose go through the dispatcher queue. // os-s6
    await absenceAlerts(
      tx,
      s.institutionId,
      absent.map((id) => ({ studentId: id, name: names.get(id) ?? 'Your child' })),
      input.date,
      '/academics/attendance',
    );
  }
  await recordAudit(tx, {
    institutionId: s.institutionId,
    actorUserId: s.userId,
    action: fin ? 'attendance.corrected' : 'attendance.marked',
    entityType: 'class',
    entityId: input.classId,
    meta: {
      date: input.date,
      count: marks.length,
      finalized: Boolean(input.finalize),
      ...(fromCourseId && { fromCourseId }),
    },
  });
  await emitEvent(tx, s.institutionId, 'attendance.marked', {
    classId: input.classId,
    date: input.date,
    count: marks.length,
  });
  return { saved: marks.length, finalized: fin || Boolean(input.finalize) };
}

/** Why a course's lesson also fills its class's daily register (owner rules 2026-12-12/13). */
export type RegisterVia = 'classTeacher' | 'firstLesson';

/**
 * The class whose daily register this course's lesson on `date` fills, or null. The class teacher's
 * course counts on days it is timetabled (the earliest if they teach several), and on any day the
 * class has no timetable. Otherwise, or with no class teacher, the class's first lesson of the day
 * counts (earliest timetabled period, breaks and empty periods skipped). A lesson belongs to a course
 * when it names the course's class and a subject of the course's name, as the timetable links them.
 */
export async function registerLesson(
  tx: Tx,
  courseId: string,
  date: string,
): Promise<{ classId: string; via: RegisterVia } | null> {
  const [co] = (
    await tx.execute<{
      class_id: string;
      name: string;
      teacher: string | null;
      ct: string | null;
    }>(sql`
      select co.class_id, lower(co.name) as name, co.teacher_user_id as teacher, k.class_teacher_user_id as ct
      from courses co join classes k on k.id = co.class_id where co.id = ${courseId}`)
  ).rows;
  if (!co) return null;
  // The class's lessons that day, earliest first, by subject name.
  const slots = (
    await tx.execute<{ subject: string }>(sql`
      select lower(sub.name) as subject from timetable_entries e
      join timetable_periods p on p.id = e.period_id
      join subjects sub on sub.id = e.subject_id
      where e.class_id = ${co.class_id} and e.day = extract(isodow from ${date}::date) and not p.is_break
      order by p.starts_at, p.period_no`)
  ).rows.map((r) => r.subject);
  const ctCourses = co.ct
    ? (
        await tx.execute<{ id: string; name: string }>(sql`
          select id, lower(name) as name from courses
          where class_id = ${co.class_id} and teacher_user_id = ${co.ct} order by lower(name), id`)
      ).rows
    : [];
  const on = (via: RegisterVia, yes: boolean) => (yes ? { classId: co.class_id, via } : null);
  if (ctCourses.length) {
    const ctSlot = slots.find((n) => ctCourses.some((c) => c.name === n));
    if (ctSlot) return on('classTeacher', co.teacher === co.ct && co.name === ctSlot);
    if (!slots.length) return on('classTeacher', ctCourses[0]?.id === courseId);
  }
  return on('firstLesson', slots.length > 0 && slots[0] === co.name);
}
