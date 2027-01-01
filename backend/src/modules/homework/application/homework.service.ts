import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { classRecipients, notifyUsers } from '../../communications/application/notify.js';

export interface HwScope extends Actor {
  /** Administrators (academics:manage) manage every class; teachers only classes where they teach. */
  admin: boolean;
}

@Injectable()
export class HomeworkService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  private async assertTeaches(tx: Tx, s: HwScope, classId: string, subjectId?: string | null) {
    if (s.admin) return;
    const ok = await tx.execute(sql`
      select 1 from classes c where c.id = ${classId} and (c.class_teacher_user_id = ${s.userId}
        or exists (select 1 from class_subjects cs where cs.class_id = c.id and cs.teacher_user_id = ${s.userId} ${subjectId ? sql`and cs.subject_id = ${subjectId}` : sql``}))`);
    if (!ok.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  }

  /**
   * The dates a due date may be: today (school time zone) up to the end of the class's academic
   * year, and the date the form starts with (the next working day).
   */
  private async dueWindow(tx: Tx, classId: string | null) {
    const today = await todayFor(tx);
    const [r] = (
      await tx.execute<{ ends: string | null; next: string }>(sql`
        select
          (select y.ends_on::text from academic_sessions y
             where y.id = coalesce(
               (select c.session_id from classes c where c.id = ${classId}::uuid),
               (select z.id from academic_sessions z where z.is_current order by z.campus_id nulls last limit 1))) as ends,
          (select d::date::text from generate_series(${today}::date + 1, ${today}::date + 7, interval '1 day') d
             where extract(isodow from d)::int = any(coalesce(
               (select working_days::int[] from institution_settings limit 1), array[1,2,3,4,5,6]))
             order by d limit 1) as next`)
    ).rows;
    const max = r?.ends ?? null;
    const next = r?.next ?? today;
    return { today, max, suggested: max && next > max ? today : next };
  }

  /** The one rule for a homework due date, on creating and on changing it. */
  private async assertDueDate(tx: Tx, classId: string, dueOn: string) {
    const { today, max } = await this.dueWindow(tx, classId);
    const problem =
      dueOn < today
        ? 'the due date cannot be in the past'
        : max && dueOn > max
          ? `the due date is after the academic year ends (${max})`
          : null;
    if (problem) throw new AppError('VALIDATION_FAILED', [{ path: 'dueOn', message: problem }]);
  }

  dates(s: HwScope, classId?: string) {
    return this.tenant(s, (tx) => this.dueWindow(tx, classId ?? null));
  }

  /** The homework, locked, for someone who teaches it. */
  private async own(tx: Tx, s: HwScope, id: string) {
    const [h] = (
      await tx.execute<{
        class_id: string;
        subject_id: string | null;
        max: string | null;
        due_on: string;
        title: string;
      }>(sql`select class_id, subject_id, max_marks::text as max, due_on::text, title
             from homework where id = ${id} for update`)
    ).rows;
    if (!h) throw new AppError('RESOURCE_NOT_FOUND');
    await this.assertTeaches(tx, s, h.class_id, h.subject_id);
    return h;
  }

  /** Change what was set. A past due date may stay; a new one follows the same rule as creating. */
  update(
    s: HwScope,
    id: string,
    input: {
      title?: string;
      instructions?: string | null;
      dueOn?: string;
      maxMarks?: number | null;
      attachmentRef?: string | null;
    },
  ) {
    return this.tenant(s, async (tx) => {
      const h = await this.own(tx, s, id);
      if (input.dueOn && input.dueOn !== h.due_on)
        await this.assertDueDate(tx, h.class_id, input.dueOn);
      if (input.maxMarks != null) {
        const [top] = (
          await tx.execute<{ top: string | null }>(
            sql`select max(marks)::text as top from homework_submissions where homework_id = ${id}`,
          )
        ).rows;
        if (top?.top && Number(top.top) > input.maxMarks)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'maxMarks', message: `a student already has ${Number(top.top)} marks` },
          ]);
      }
      const set = (column: string, v: unknown) => (v === undefined ? sql.raw(column) : sql`${v}`);
      await tx.execute(sql`
        update homework set
          title = ${set('title', input.title)},
          instructions = ${set('instructions', input.instructions)},
          due_on = ${set('due_on', input.dueOn)}::date,
          max_marks = ${set('max_marks', input.maxMarks)}::numeric,
          attachment_ref = ${set('attachment_ref', input.attachmentRef)}
        where id = ${id}`);
      // Whether work was late follows the new date.
      if (input.dueOn && input.dueOn !== h.due_on)
        await tx.execute(sql`
          update homework_submissions set is_late =
            (submitted_at at time zone coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi'))::date > ${input.dueOn}::date
          where homework_id = ${id}`);
      await this.audit(tx, s, 'homework.updated', 'homework', id);
    });
  }

  /** Removes it with every hand-in and mark. */
  remove(s: HwScope, id: string) {
    return this.tenant(s, async (tx) => {
      const h = await this.own(tx, s, id);
      await tx.execute(sql`delete from homework_submissions where homework_id = ${id}`);
      await tx.execute(sql`delete from homework where id = ${id}`);
      await this.audit(tx, s, 'homework.deleted', 'homework', id, { name: h.title });
    });
  }

  create(
    s: HwScope,
    input: {
      classId: string;
      subjectId?: string;
      title: string;
      instructions?: string;
      dueOn: string;
      maxMarks?: number;
      attachmentRef?: string;
    },
  ) {
    return this.tenant(s, async (tx) => {
      await this.assertTeaches(tx, s, input.classId, input.subjectId);
      await this.assertDueDate(tx, input.classId, input.dueOn);
      const r = await tx.execute<{ id: string }>(sql`
        insert into homework (institution_id, class_id, subject_id, title, instructions, due_on, max_marks, attachment_ref, created_by)
        values (${s.institutionId}, ${input.classId}, ${input.subjectId ?? null}, ${input.title}, ${input.instructions ?? null}, ${input.dueOn}::date, ${input.maxMarks ?? null}, ${input.attachmentRef ?? null}, ${s.userId}) returning id`);
      const id = r.rows[0]?.id as string;
      const to = await classRecipients(tx, input.classId, true);
      await notifyUsers(tx, s.institutionId, to, {
        kind: 'homework',
        title: `New homework: ${input.title}`,
        body: `Due ${input.dueOn}.`,
        link: '/academics/homework',
      });
      await this.audit(tx, s, 'homework.created', 'homework', id);
      return { id };
    });
  }

  /** Staff list: all homework for classes the caller manages, newest first, with submission counts. */
  list(s: HwScope) {
    return this.tenant(s, async (tx) =>
      (
        await tx.execute<{
          id: string;
          title: string;
          class_id: string;
          class_name: string;
          subject: string | null;
          due_on: string;
          submitted: number;
          students: number;
          graded: number;
        }>(sql`
          select h.id, h.title, h.class_id, c.name as class_name, sb.name as subject, h.due_on::text,
            (select count(*)::int from homework_submissions x where x.homework_id = h.id) as submitted,
            (select count(*)::int from homework_submissions x where x.homework_id = h.id and x.marks is not null) as graded,
            (select count(*)::int from class_enrolments e where e.class_id = h.class_id
               and e.session_id = coalesce(c.session_id, (select y.id from academic_sessions y where y.is_current order by y.campus_id nulls last limit 1))
               and e.status in ('enrolled', 'completed')) as students
          from homework h join classes c on c.id = h.class_id left join subjects sb on sb.id = h.subject_id
          ${s.admin ? sql`` : sql`where c.class_teacher_user_id = ${s.userId} or exists (select 1 from class_subjects cs where cs.class_id = c.id and cs.teacher_user_id = ${s.userId})`}
          order by h.due_on desc, h.created_at desc limit 200`)
      ).rows.map((x) => ({
        id: x.id,
        title: x.title,
        classId: x.class_id,
        className: x.class_name,
        subject: x.subject,
        dueOn: x.due_on,
        submitted: x.submitted,
        graded: x.graded,
        students: x.students,
      })),
    );
  }

  detail(s: HwScope, id: string) {
    return this.tenant(s, async (tx) => {
      const [h] = (
        await tx.execute<{
          id: string;
          class_id: string;
          title: string;
          instructions: string | null;
          due_on: string;
          max_marks: string | null;
          attachment_ref: string | null;
          class_name: string;
          subject: string | null;
          subject_id: string | null;
        }>(sql`
        select h.id, h.class_id, h.title, h.instructions, h.due_on::text, h.max_marks::text, h.attachment_ref, c.name as class_name, sb.name as subject, h.subject_id
        from homework h join classes c on c.id = h.class_id left join subjects sb on sb.id = h.subject_id where h.id = ${id}`)
      ).rows;
      if (!h) throw new AppError('RESOURCE_NOT_FOUND');
      await this.assertTeaches(tx, s, h.class_id, h.subject_id);
      const subs = await tx.execute<{
        user_id: string;
        name: string;
        answer: string | null;
        attachment_ref: string | null;
        submitted_at: string | null;
        is_late: boolean | null;
        marks: string | null;
        feedback: string | null;
      }>(sql`
        select e.student_user_id as user_id, u.display_name as name, x.answer, x.attachment_ref, x.submitted_at::text, x.is_late, x.marks::text, x.feedback
        from class_enrolments e join users u on u.id = e.student_user_id
        left join homework_submissions x on x.homework_id = ${id} and x.student_user_id = e.student_user_id
        where e.class_id = ${h.class_id} and e.status in ('enrolled', 'completed')
          and e.session_id = coalesce((select c.session_id from classes c where c.id = ${h.class_id}),
                                      (select y.id from academic_sessions y where y.is_current order by y.campus_id nulls last limit 1))
        order by u.display_name`);
      const window = await this.dueWindow(tx, h.class_id);
      const overdue = h.due_on < window.today;
      return {
        id: h.id,
        classId: h.class_id,
        /** Past its due date; `today` is the school's. */
        overdue,
        today: window.today,
        lastDueOn: window.max,
        title: h.title,
        instructions: h.instructions,
        dueOn: h.due_on,
        maxMarks: h.max_marks === null ? null : Number(h.max_marks),
        attachmentRef: h.attachment_ref,
        className: h.class_name,
        subject: h.subject,
        students: subs.rows.map((x) => ({
          userId: x.user_id,
          name: x.name,
          submitted: x.submitted_at !== null,
          /** The student sent something themselves: it cannot be marked "not handed in". */
          online: x.answer !== null || x.attachment_ref !== null,
          status:
            x.marks !== null
              ? 'graded'
              : x.submitted_at !== null
                ? 'handed_in'
                : overdue
                  ? 'missing'
                  : 'pending',
          answer: x.answer,
          attachmentRef: x.attachment_ref,
          submittedAt: x.submitted_at,
          isLate: x.is_late ?? false,
          marks: x.marks === null ? null : Number(x.marks),
          feedback: x.feedback,
        })),
      };
    });
  }

  /**
   * Marks, feedback and "handed in" for one student, including work handed in on paper: entering a
   * mark or ticking it records the hand-in.
   */
  grade(
    s: HwScope,
    id: string,
    studentUserId: string,
    input: { marks?: number; feedback?: string; handedIn?: boolean },
  ) {
    return this.tenant(s, async (tx) => {
      const h = await this.own(tx, s, id);
      if (input.marks !== undefined && h.max !== null && input.marks > Number(h.max))
        throw new AppError('RESULT_MARKS_EXCEED_TOTAL');
      const [there] = (
        await tx.execute<{ ok: boolean; online: boolean | null }>(sql`
          select true as ok, x.answer is not null or x.attachment_ref is not null as online
          from class_enrolments e
          left join homework_submissions x on x.homework_id = ${id} and x.student_user_id = e.student_user_id
          where e.class_id = ${h.class_id} and e.student_user_id = ${studentUserId}
            and e.status in ('enrolled', 'completed') limit 1`)
      ).rows;
      if (!there) throw new AppError('RESOURCE_NOT_FOUND');
      if (input.handedIn === false) {
        if (there.online)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'handedIn', message: 'this student sent the work online' },
          ]);
        await tx.execute(
          sql`delete from homework_submissions where homework_id = ${id} and student_user_id = ${studentUserId}`,
        );
      } else {
        const late = (await todayFor(tx)) > h.due_on;
        await tx.execute(sql`
          insert into homework_submissions (institution_id, homework_id, student_user_id, is_late)
          values (${s.institutionId}, ${id}, ${studentUserId}, ${late})
          on conflict (homework_id, student_user_id) do nothing`);
        if (input.marks !== undefined || input.feedback !== undefined)
          await tx.execute(sql`
            update homework_submissions set marks = coalesce(${input.marks ?? null}::numeric, marks),
              feedback = coalesce(${input.feedback ?? null}, feedback), graded_by = ${s.userId}, graded_at = now()
            where homework_id = ${id} and student_user_id = ${studentUserId}`);
      }
      await this.audit(tx, s, 'homework.graded', 'homework', id, { studentUserId });
    });
  }

  /** A student's own homework (and a guardian's children): published to the class, with submission state. */
  forStudents(a: Actor, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      return (
        await tx.execute<{
          id: string;
          title: string;
          instructions: string | null;
          due_on: string;
          subject: string | null;
          class_name: string;
          student_user_id: string;
          student_name: string;
          submitted_at: string | null;
          is_late: boolean | null;
          marks: string | null;
          feedback: string | null;
          max: string | null;
          attachment_ref: string | null;
        }>(sql`
          select h.id, h.title, h.instructions, h.due_on::text, sb.name as subject, c.name as class_name, e.student_user_id, u.display_name as student_name,
            x.submitted_at::text, x.is_late, x.marks::text, x.feedback, h.max_marks::text as max, h.attachment_ref
          from homework h join classes c on c.id = h.class_id left join subjects sb on sb.id = h.subject_id
          join class_enrolments e on e.class_id = h.class_id and e.status = 'enrolled' join academic_sessions a on a.id = e.session_id and a.is_current
          join users u on u.id = e.student_user_id
          left join homework_submissions x on x.homework_id = h.id and x.student_user_id = e.student_user_id
          where e.student_user_id in (${sql.join(
            studentIds.map((i) => sql`${i}`),
            sql`, `,
          )}) order by h.due_on desc limit 200`)
      ).rows.map((x) => ({
        id: x.id,
        title: x.title,
        instructions: x.instructions,
        dueOn: x.due_on,
        subject: x.subject,
        className: x.class_name,
        studentUserId: x.student_user_id,
        studentName: x.student_name,
        submitted: x.submitted_at !== null,
        isLate: x.is_late ?? false,
        marks: x.marks === null ? null : Number(x.marks),
        maxMarks: x.max === null ? null : Number(x.max),
        feedback: x.feedback,
        attachmentRef: x.attachment_ref,
        status: x.submitted_at
          ? x.marks !== null
            ? 'graded'
            : 'submitted'
          : x.due_on < today
            ? 'overdue'
            : 'pending',
      }));
    });
  }

  /** A student hands in their own work. Work handed in after the due date is kept and marked late. */
  submit(a: Actor, id: string, input: { answer?: string; attachmentRef?: string }) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const [h] = (
        await tx.execute<{ due_on: string }>(sql`
        select h.due_on::text from homework h join class_enrolments e on e.class_id = h.class_id and e.status = 'enrolled'
        join academic_sessions x on x.id = e.session_id and x.is_current where h.id = ${id} and e.student_user_id = ${a.userId}`)
      ).rows;
      if (!h) throw new AppError('RESOURCE_NOT_FOUND');
      // Work that has been marked is final: say so instead of silently ignoring the change.
      const marked = await tx.execute(
        sql`select 1 from homework_submissions where homework_id = ${id} and student_user_id = ${a.userId} and marks is not null`,
      );
      if (marked.rows.length) throw new AppError('HOMEWORK_ALREADY_GRADED');
      const late = today > h.due_on;
      await tx.execute(sql`
        insert into homework_submissions (institution_id, homework_id, student_user_id, answer, attachment_ref, is_late)
        values (${a.institutionId}, ${id}, ${a.userId}, ${input.answer ?? null}, ${input.attachmentRef ?? null}, ${late})
        on conflict (homework_id, student_user_id) do update set answer = excluded.answer, attachment_ref = excluded.attachment_ref, submitted_at = now(), is_late = excluded.is_late
        where homework_submissions.marks is null`);
      await this.audit(tx, a, 'homework.submitted', 'homework', id, { late });
      return { late };
    });
  }
}
