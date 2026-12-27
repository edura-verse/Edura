import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  classRecipients,
  guardiansOf,
  notifyUsers,
} from '../../communications/application/notify.js';
import {
  addMinutes,
  generateDateSheet,
  type SectionMode,
  type SheetClass,
} from '../domain/date-sheet.js';
import { type DateSheetClass, renderDateSheets } from './date-sheet-pdf.js';

export interface ScheduleClass {
  id: string;
  grade: string;
  section: string;
  students: number;
  subjects: { subjectId: string; name: string }[];
}

export interface PaperInput {
  subjectId: string;
  maxMarks: number;
  passMarks: number;
  examDate: string;
  startTime: string;
  durationMin: number;
  format: 'written' | 'oral' | 'practical' | 'mcq';
}

export interface Notify {
  students: boolean;
  guardians: boolean;
  teachers: boolean;
  sms: boolean;
}

export interface BatchInput {
  name: string;
  type: string;
  sessionId: string;
  termId?: string;
  holidays: { date: string; name: string }[];
  classes: { classId: string; papers: PaperInput[] }[];
  announce: Notify | null;
}

const longDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

@Injectable()
export class ExamScheduleService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** The date sheet as a PDF, one page per class. The sheet may be a draft, so the caller sends it. */
  async sheetPdf(a: Actor, exam: string, classes: DateSheetClass[]) {
    const school = await this.tenant(a, async (tx) => {
      const [s] = (
        await tx.execute<{
          name: string;
          address: string | null;
          phone: string | null;
          email: string | null;
          brand_color: string | null;
          logo: Buffer | null;
        }>(sql`
          select coalesce(st.display_name, i.legal_name) as name, st.address, st.phone, st.email, st.brand_color, st.logo
          from institutions i left join institution_settings st on st.institution_id = i.id where i.id = ${a.institutionId}`)
      ).rows;
      return s;
    });
    const file = await renderDateSheets(
      {
        name: school?.name ?? 'School',
        address: school?.address ?? null,
        phone: school?.phone ?? null,
        email: school?.email ?? null,
        brandColor: school?.brand_color ?? null,
        logo: school?.logo ?? null,
      },
      exam,
      classes,
    );
    const slug = (classes.length === 1 ? `${exam}-${classes[0]?.name}` : `${exam}-all-classes`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return { file, name: `date-sheet-${slug || 'exam'}.pdf` };
  }

  /** Every class of the current year with its students and subjects: what the picker shows. */
  classes(a: Actor): Promise<ScheduleClass[]> {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        id: string;
        grade: string;
        section: string;
        students: number;
        subjects: { subjectId: string; name: string }[];
      }>(sql`
        select c.id, c.name as grade, s.name as section,
          (select count(*)::int from class_enrolments e
            join students st on st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is null
            where e.class_id = c.id and e.session_id = c.session_id and e.status = 'enrolled') as students,
          coalesce((select json_agg(json_build_object('subjectId', cs.subject_id, 'name', sb.name) order by sb.name)
            from class_subjects cs join subjects sb on sb.id = cs.subject_id where cs.class_id = c.id), '[]'::json) as subjects
        from classes c join sections s on s.id = c.section_id
        where c.session_id is null or exists (select 1 from academic_sessions y where y.id = c.session_id and y.is_current)
        order by c.level nulls last, c.name, s.sort_order, s.name`);
      return r.rows.map((x) => ({
        id: x.id,
        grade: x.grade,
        section: x.section,
        students: x.students,
        subjects: x.subjects,
      }));
    });
  }

  /** The random date sheet for these classes. Calendar holidays inside the window are skipped too. */
  generate(
    a: Actor,
    input: {
      classIds: string[];
      startDate: string;
      skipWeekends: boolean;
      skipCalendarHolidays: boolean;
      holidays: { date: string; name: string }[];
      papersPerDay: number;
      modes: Record<string, SectionMode>;
      seed: number;
      random: boolean;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const all = await this.classes(a);
      const picked = input.classIds.map((id) => all.find((c) => c.id === id));
      if (picked.some((c) => !c)) throw new AppError('RESOURCE_NOT_FOUND');
      const classes: SheetClass[] = (picked as ScheduleClass[])
        .filter((c) => c.subjects.length > 0)
        .map((c) => ({ classId: c.id, grade: c.grade, section: c.section, subjects: c.subjects }));
      if (!classes.length)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'classIds', message: 'none of these classes has subjects yet' },
        ]);
      const skip = input.holidays.map((h) => h.date);
      let calendar: { title: string; date: string }[] = [];
      if (input.skipCalendarHolidays) {
        const r = await tx.execute<{ title: string; d: string }>(sql`
          select e.title, to_char(g.d, 'YYYY-MM-DD') as d
          from calendar_events e, generate_series(e.starts_on, least(e.ends_on, e.starts_on + 60), interval '1 day') as g(d)
          where e.category = 'holiday' and e.status = 'published'
            and e.ends_on >= ${input.startDate}::date and e.starts_on <= (${input.startDate}::date + 120)`);
        calendar = r.rows.map((x) => ({ title: x.title, date: x.d }));
        skip.push(...calendar.map((c) => c.date));
      }
      const sheet = generateDateSheet({
        classes,
        startDate: input.startDate,
        skipWeekends: input.skipWeekends,
        skipDates: skip,
        papersPerDay: input.papersPerDay,
        modes: input.modes,
        seed: input.seed,
        random: input.random,
      });
      const usedCalendar = calendar.filter((c) => {
        const first = sheet.days[0];
        const last = sheet.days[sheet.days.length - 1];
        return first && last && c.date >= first && c.date <= last;
      });
      return {
        days: sheet.days,
        papers: sheet.papers,
        calendarHolidays: usedCalendar,
        skippedClasses: (picked as ScheduleClass[])
          .filter((c) => c.subjects.length === 0)
          .map((c) => c.id),
      };
    });
  }

  /** One exam per class, made together; announced at once when asked to. */
  createBatch(a: Actor, input: BatchInput) {
    return this.tenant(a, async (tx) => {
      const batchId = randomUUID();
      const sessionOk = await tx.execute(
        sql`select 1 from academic_sessions where id = ${input.sessionId}`,
      );
      if (!sessionOk.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      if (input.termId) {
        const t = await tx.execute(
          sql`select 1 from terms where id = ${input.termId} and session_id = ${input.sessionId}`,
        );
        if (!t.rows.length)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'termId', message: 'that term belongs to a different academic year' },
          ]);
      }
      const holidays = JSON.stringify(input.holidays);
      const made: { examId: string; classId: string }[] = [];
      for (const c of input.classes) {
        const [cl] = (
          await tx.execute<{ session_id: string | null }>(
            sql`select session_id from classes where id = ${c.classId}`,
          )
        ).rows;
        if (!cl) throw new AppError('RESOURCE_NOT_FOUND');
        if (cl.session_id && cl.session_id !== input.sessionId)
          throw new AppError('ACADEMICS_WRONG_YEAR');
        let examId: string;
        try {
          const [e] = (
            await tx.execute<{ id: string }>(sql`
              insert into exams (institution_id, name, type, session_id, term_id, class_id, created_by, batch_id, holidays)
              values (${a.institutionId}, ${input.name}, ${input.type}, ${input.sessionId}, ${input.termId ?? null},
                      ${c.classId}, ${a.userId}, ${batchId}, ${holidays}::jsonb)
              returning id`)
          ).rows;
          examId = (e as { id: string }).id;
        } catch (err) {
          if (pgConstraint(err) === 'exams_class_name_session_key')
            throw new AppError('RESOURCE_CONFLICT');
          throw err;
        }
        for (const p of c.papers) {
          await tx.execute(sql`
            insert into exam_papers (institution_id, exam_id, subject_id, max_marks, pass_marks, exam_date, start_time, duration_min, format)
            values (${a.institutionId}, ${examId}, ${p.subjectId}, ${p.maxMarks}, ${p.passMarks}, ${p.examDate}::date,
                    ${p.startTime}, ${p.durationMin}, ${p.format})`);
        }
        made.push({ examId, classId: c.classId });
      }
      await this.audit(tx, a, 'results.exams_batch_created', 'exam', undefined, {
        exam: input.name,
        classes: made.length,
        announced: Boolean(input.announce),
      });
      const told = input.announce ? await this.announceIn(tx, a, batchId, input.announce) : null;
      return { batchId, exams: made, told };
    });
  }

  announce(a: Actor, batchId: string, to: Notify) {
    return this.tenant(a, async (tx) => ({ told: await this.announceIn(tx, a, batchId, to) }));
  }

  /** Marks the batch announced and notifies students, guardians and teachers of its classes. */
  private async announceIn(tx: Tx, a: Actor, batchId: string, to: Notify) {
    const exams = (
      await tx.execute<{
        id: string;
        name: string;
        class_id: string;
        first: string | null;
        class_name: string;
      }>(sql`
        select e.id, e.name, e.class_id, c.name || ' · ' || s.name as class_name,
          (select min(p.exam_date)::text from exam_papers p where p.exam_id = e.id) as first
        from exams e join classes c on c.id = e.class_id join sections s on s.id = c.section_id
        where e.batch_id = ${batchId}`)
    ).rows;
    if (!exams.length) throw new AppError('RESOURCE_NOT_FOUND');
    await tx.execute(
      sql`update exams set announced_at = now() where batch_id = ${batchId} and announced_at is null`,
    );
    const first = exams
      .map((e) => e.first)
      .filter((d): d is string => Boolean(d))
      .sort()[0];
    const name = (exams[0] as { name: string }).name;
    const when = first ? `starts on ${longDate(first)}` : 'dates are set';
    const students = new Set<string>();
    const teachers = new Set<string>();
    for (const e of exams) {
      for (const u of await classRecipients(tx, e.class_id, false, true)) students.add(u);
      if (to.teachers) {
        const t = await tx.execute<{ u: string }>(sql`
          select class_teacher_user_id as u from classes where id = ${e.class_id} and class_teacher_user_id is not null
          union select teacher_user_id from class_subjects where class_id = ${e.class_id} and teacher_user_id is not null`);
        for (const r of t.rows) teachers.add(r.u);
      }
    }
    const link = '/results/dates';
    const channels = to.sms ? (['in_app', 'sms'] as const) : (['in_app'] as const);
    let told = 0;
    if (to.students && students.size)
      told += await notifyUsers(tx, a.institutionId, [...students], {
        kind: 'exam_dates',
        title: 'Your exam dates have been announced',
        body: `${name} ${when}. Open your date sheet to see each paper, its time and its format.`,
        link,
        channels: [...channels],
      });
    if (to.guardians && students.size) {
      const g = await guardiansOf(tx, [...students]);
      told += await notifyUsers(tx, a.institutionId, g, {
        kind: 'exam_dates',
        title: 'Exam dates announced for your child',
        body: `${name} ${when}. The date sheet is on your child's Results page.`,
        link,
        channels: [...channels],
      });
    }
    if (teachers.size)
      told += await notifyUsers(tx, a.institutionId, [...teachers], {
        kind: 'exam_dates',
        title: `Exam dates announced: ${name}`,
        body: `${name} ${when}, for ${exams.map((e) => e.class_name).join(', ')}.`,
        link: '/results/exams',
      });
    await this.audit(tx, a, 'results.exam_dates_announced', 'exam', undefined, {
      exam: name,
      told,
    });
    return told;
  }

  /** Announced date sheets of the classes these students are in (own record or linked children). */
  datesForStudents(a: Actor, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        exam_id: string;
        name: string;
        class_name: string;
        student_user_id: string;
        student_name: string;
        announced_at: string;
        holidays: { date: string; name: string }[];
      }>(sql`
        select distinct e.id as exam_id, e.name, c.name || ' · ' || s.name as class_name, en.student_user_id,
          u.display_name as student_name, e.announced_at::text, e.holidays, e.created_at
        from exams e
        join classes c on c.id = e.class_id join sections s on s.id = c.section_id
        join class_enrolments en on en.class_id = e.class_id and en.session_id = e.session_id and en.status = 'enrolled'
        join users u on u.id = en.student_user_id
        where e.announced_at is not null and e.status <> 'published' and en.student_user_id in (${inList(studentIds)})
        order by e.created_at desc`);
      return Promise.all(
        r.rows.map(async (x) => ({
          examId: x.exam_id,
          name: x.name,
          className: x.class_name,
          studentUserId: x.student_user_id,
          studentName: x.student_name,
          announcedAt: x.announced_at,
          holidays: x.holidays,
          papers: (
            await tx.execute<{
              subject: string;
              date: string | null;
              start_time: string | null;
              duration_min: number | null;
              format: string | null;
              max_marks: number;
            }>(sql`
              select sb.name as subject, p.exam_date::text as date, p.start_time, p.duration_min, p.format, p.max_marks
              from exam_papers p join subjects sb on sb.id = p.subject_id
              where p.exam_id = ${x.exam_id} order by p.exam_date nulls last, p.start_time nulls last, sb.name`)
          ).rows.map((p) => ({
            subject: p.subject,
            date: p.date,
            startTime: p.start_time,
            endTime:
              p.start_time && p.duration_min ? addMinutes(p.start_time, p.duration_min) : null,
            format: p.format,
            maxMarks: p.max_marks,
          })),
        })),
      );
    });
  }

  /** Batches whose dates are saved but not yet announced: the exams list offers "Announce". */
  pendingBatches(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{ batch_id: string; name: string; classes: number }>(sql`
          select batch_id, min(name) as name, count(*)::int as classes from exams
          where batch_id is not null and announced_at is null group by batch_id order by min(created_at) desc`)
      ).rows.map((x) => ({ batchId: x.batch_id, name: x.name, classes: x.classes })),
    );
  }
}
