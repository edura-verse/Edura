import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { changes } from '../../../platform/audit/describe.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { examMarks, examPapers, exams, gradeBands } from '../infrastructure/schema.js';

export interface ResultsScope extends Actor {
  /** Administrators (results:manage / approve / publish) see and edit every exam. */
  admin: boolean;
}

const DEFAULT_BANDS = [
  { minPercent: 90, grade: 'A+', remark: 'Outstanding' },
  { minPercent: 80, grade: 'A', remark: 'Excellent' },
  { minPercent: 70, grade: 'B', remark: 'Very good' },
  { minPercent: 60, grade: 'C', remark: 'Good' },
  { minPercent: 50, grade: 'D', remark: 'Satisfactory' },
  { minPercent: 40, grade: 'E', remark: 'Needs improvement' },
  { minPercent: 0, grade: 'F', remark: 'Fail' },
];

export const gradeFor = (percent: number, bands: { minPercent: number; grade: string }[]) =>
  [...bands].sort((a, b) => b.minPercent - a.minPercent).find((b) => percent >= b.minPercent)
    ?.grade ?? '—';

/** Competition ranking: equal totals share a position (1, 2, 2, 4). */
export function rank(totals: number[]): number[] {
  const sorted = [...totals].sort((a, b) => b - a);
  return totals.map((t) => sorted.indexOf(t) + 1);
}

export interface Broadsheet {
  exam: {
    id: string;
    name: string;
    type: string;
    status: string;
    className: string;
    sessionName: string;
  };
  subjects: { id: string; name: string; maxMarks: number; passMarks: number }[];
  rows: {
    userId: string;
    name: string;
    rollNo: string | null;
    marks: Record<string, { marks: number | null; absent: boolean }>;
    total: number;
    max: number;
    percent: number;
    grade: string;
    position: number;
    passed: boolean;
  }[];
}

/** Audit action per workflow step, in the words a school uses. */
const STEP: Record<string, string> = { under_review: 'submitted', draft: 'returned' };

@Injectable()
export class ResultsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  async bands(tx: Tx) {
    const rows = await tx
      .select({
        minPercent: gradeBands.minPercent,
        grade: gradeBands.grade,
        remark: gradeBands.remark,
      })
      .from(gradeBands);
    return rows.length ? rows : DEFAULT_BANDS;
  }

  getBands(a: Actor) {
    return this.tenant(a, async (tx) => ({
      custom: (await tx.select().from(gradeBands)).length > 0,
      bands: (await this.bands(tx)).sort((x, y) => y.minPercent - x.minPercent),
    }));
  }

  /** Replaces the whole scale. It must reach 0% so every mark gets a grade. */
  setBands(a: Actor, bands: { minPercent: number; grade: string; remark?: string }[]) {
    if (!bands.some((b) => b.minPercent === 0))
      throw new AppError('VALIDATION_FAILED', [
        { path: 'bands', message: 'the scale must include a grade starting at 0%' },
      ]);
    return this.tenant(a, async (tx) => {
      const scale = (b: { minPercent: number; grade: string }[]) =>
        [...b]
          .sort((x, y) => y.minPercent - x.minPercent)
          .map((x) => `${x.grade} ${x.minPercent}%+`)
          .join(', ');
      const before = scale(await this.bands(tx));
      await tx.delete(gradeBands);
      await tx
        .insert(gradeBands)
        .values(
          bands.map((b) => ({ institutionId: a.institutionId, ...b, remark: b.remark ?? null })),
        );
      await this.audit(tx, a, 'results.bands_saved', 'grade_bands', undefined, {
        count: bands.length,
        changes: changes({ gradingScale: before }, { gradingScale: scale(bands) }),
      });
    });
  }

  // ── Exams ──────────────────────────────────────────────────────────────
  list(s: ResultsScope) {
    return this.tenant(s, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          type: string;
          status: string;
          class_id: string;
          class_name: string;
          session_name: string;
          papers: number;
        }>(sql`
          select e.id, e.name, e.type, e.status, e.class_id, c.name as class_name, x.name as session_name,
            (select count(*)::int from exam_papers p where p.exam_id = e.id) as papers
          from exams e join classes c on c.id = e.class_id join academic_sessions x on x.id = e.session_id
          ${s.admin ? sql`` : sql`where c.class_teacher_user_id = ${s.userId} or exists (select 1 from class_subjects cs where cs.class_id = e.class_id and cs.teacher_user_id = ${s.userId})`}
          order by e.created_at desc`)
      ).rows.map((x) => ({
        id: x.id,
        name: x.name,
        type: x.type,
        status: x.status,
        classId: x.class_id,
        className: x.class_name,
        sessionName: x.session_name,
        papers: x.papers,
      })),
    );
  }

  create(
    a: Actor,
    input: {
      name: string;
      type: string;
      sessionId: string;
      termId?: string;
      classId: string;
      papers: { subjectId: string; maxMarks: number; passMarks: number; examDate?: string }[];
    },
  ) {
    return this.tenant(a, async (tx) => {
      // Marks are entered for the students of the class in its academic year, so the exam must be
      // for that year, and a term must be one of that year's terms.
      const [c] = (
        await tx.execute<{ session_id: string | null }>(
          sql`select session_id from classes where id = ${input.classId}`,
        )
      ).rows;
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      if (c.session_id && c.session_id !== input.sessionId)
        throw new AppError('ACADEMICS_WRONG_YEAR');
      if (input.termId) {
        const t = await tx.execute(
          sql`select 1 from terms where id = ${input.termId} and session_id = ${input.sessionId}`,
        );
        if (!t.rows.length)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'termId', message: 'that term belongs to a different academic year' },
          ]);
      }
      const [e] = await tx
        .insert(exams)
        .values({
          institutionId: a.institutionId,
          name: input.name,
          type: input.type,
          sessionId: input.sessionId,
          termId: input.termId ?? null,
          classId: input.classId,
          createdBy: a.userId,
        })
        .returning({ id: exams.id });
      if (!e) throw new Error('exam insert failed');
      if (input.papers.length)
        await tx.insert(examPapers).values(
          input.papers.map((p) => ({
            institutionId: a.institutionId,
            examId: e.id,
            ...p,
            examDate: p.examDate ?? null,
          })),
        );
      await this.audit(tx, a, 'results.exam_created', 'exam', e.id, { exam: input.name });
      return { id: e.id };
    });
  }

  private async load(tx: Tx, id: string) {
    const [e] = await tx.select().from(exams).where(eq(exams.id, id));
    if (!e) throw new AppError('RESOURCE_NOT_FOUND');
    return e;
  }

  /** Teachers may touch an exam only for classes where they teach at least one subject or are class teacher. */
  private async assertVisible(tx: Tx, s: ResultsScope, examId: string) {
    const e = await this.load(tx, examId);
    if (!s.admin) {
      const ok =
        await tx.execute(sql`select 1 from classes c where c.id = ${e.classId} and (c.class_teacher_user_id = ${s.userId}
        or exists (select 1 from class_subjects cs where cs.class_id = c.id and cs.teacher_user_id = ${s.userId}))`);
      if (!ok.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    }
    return e;
  }

  /** The marks sheet for one subject of an exam: every student in the class that session. */
  sheet(s: ResultsScope, examId: string, subjectId: string) {
    return this.tenant(s, async (tx) => {
      const e = await this.assertVisible(tx, s, examId);
      const [p] = await tx
        .select()
        .from(examPapers)
        .where(and(eq(examPapers.examId, examId), eq(examPapers.subjectId, subjectId)));
      if (!p) throw new AppError('RESOURCE_NOT_FOUND');
      const r = await tx.execute<{
        user_id: string;
        name: string;
        roll_no: string | null;
        marks: string | null;
        absent: boolean | null;
      }>(sql`
        select en.student_user_id as user_id, u.display_name as name, en.roll_no, m.marks::text, m.absent
        from class_enrolments en join users u on u.id = en.student_user_id
        left join exam_marks m on m.exam_id = ${examId} and m.subject_id = ${subjectId} and m.student_user_id = en.student_user_id
        where en.class_id = ${e.classId} and en.session_id = ${e.sessionId} and en.status in ('enrolled', 'completed')
        order by nullif(regexp_replace(en.roll_no, '\\D', '', 'g'), '')::int nulls last, u.display_name`);
      return {
        status: e.status,
        maxMarks: p.maxMarks,
        passMarks: p.passMarks,
        students: r.rows.map((x) => ({
          studentUserId: x.user_id,
          name: x.name,
          rollNo: x.roll_no,
          marks: x.marks === null ? null : Number(x.marks),
          absent: x.absent ?? false,
        })),
      };
    });
  }

  saveMarks(
    s: ResultsScope,
    examId: string,
    subjectId: string,
    rows: { studentUserId: string; marks: number | null; absent?: boolean }[],
  ) {
    return this.tenant(s, async (tx) => {
      const e = await this.assertVisible(tx, s, examId);
      if (e.status !== 'draft') throw new AppError('RESULTS_LOCKED');
      const [p] = await tx
        .select()
        .from(examPapers)
        .where(and(eq(examPapers.examId, examId), eq(examPapers.subjectId, subjectId)));
      if (!p) throw new AppError('RESOURCE_NOT_FOUND');
      if (!s.admin) {
        const mine = await tx.execute(
          sql`select 1 from class_subjects where class_id = ${e.classId} and subject_id = ${subjectId} and teacher_user_id = ${s.userId}`,
        );
        if (!mine.rows.length) throw new AppError('RESULTS_NOT_YOUR_SUBJECT');
      }
      const enrolled = new Set(
        (
          await tx.execute<{ student_user_id: string }>(sql`
        select student_user_id from class_enrolments where class_id = ${e.classId} and session_id = ${e.sessionId} and status in ('enrolled', 'completed')`)
        ).rows.map((x) => x.student_user_id),
      );
      for (const r of rows) {
        if (!enrolled.has(r.studentUserId)) throw new AppError('STUDENT_NOT_IN_CLASS');
        if (r.marks !== null && r.marks > p.maxMarks)
          throw new AppError('RESULT_MARKS_EXCEED_TOTAL');
      }
      // What each student had before, so the audit log can show only the marks that changed.
      const was = new Map(
        (
          await tx.execute<{ student_user_id: string; marks: string | null; absent: boolean }>(sql`
            select student_user_id, marks::text, absent from exam_marks
            where exam_id = ${examId} and subject_id = ${subjectId}`)
        ).rows.map((x) => [
          x.student_user_id,
          x.absent ? 'absent' : x.marks === null ? null : Number(x.marks),
        ]),
      );
      if (rows.length) {
        await tx
          .insert(examMarks)
          .values(
            rows.map((r) => ({
              institutionId: s.institutionId,
              examId,
              subjectId,
              studentUserId: r.studentUserId,
              marks: r.absent || r.marks === null ? null : String(r.marks),
              absent: Boolean(r.absent),
              enteredBy: s.userId,
            })),
          )
          .onConflictDoUpdate({
            target: [examMarks.examId, examMarks.subjectId, examMarks.studentUserId],
            set: {
              marks: sql`excluded.marks`,
              absent: sql`excluded.absent`,
              enteredBy: sql`excluded.entered_by`,
              updatedAt: sql`now()`,
            },
          });
      }
      const moved = rows
        .map((r) => ({
          studentUserId: r.studentUserId,
          from: was.get(r.studentUserId) ?? null,
          to: r.absent ? 'absent' : (r.marks ?? null),
        }))
        .filter((r) => r.from !== r.to);
      if (moved.length) {
        const names = new Map(
          (
            await tx.execute<{ id: string; name: string }>(sql`
              select id, display_name as name from users
              where id in (${sql.join(
                moved.map((r) => sql`${r.studentUserId}`),
                sql`, `,
              )})`)
          ).rows.map((x) => [x.id, x.name]),
        );
        const [subject] = (
          await tx.execute<{ name: string }>(sql`select name from subjects where id = ${subjectId}`)
        ).rows;
        await this.audit(tx, s, 'results.marks_saved', 'exam', examId, {
          exam: e.name,
          subject: subject?.name,
          subjectId,
          marks: moved
            .slice(0, 200)
            .map((r) => ({ ...r, student: names.get(r.studentUserId) ?? '' })),
        });
      }
      return { saved: rows.length };
    });
  }

  // ── Workflow: draft -> under_review -> approved -> published ───────────
  private async move(
    a: Actor,
    id: string,
    from: string[],
    to: string,
    extra: Partial<typeof exams.$inferInsert> = {},
    check?: (tx: Tx) => Promise<void>,
  ) {
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`select 1 from exams where id = ${id} for update`);
      const e = await this.load(tx, id);
      if (!from.includes(e.status)) throw new AppError('RESULTS_INVALID_TRANSITION');
      await check?.(tx);
      await tx
        .update(exams)
        .set({ status: to, ...extra })
        .where(eq(exams.id, id));
      await this.audit(tx, a, `results.exam_${STEP[to] ?? to}`, 'exam', id, {
        from: e.status,
        exam: e.name,
      });
    });
  }

  /** Marks must be complete (a mark or "absent" for every student in every subject) before review. */
  submit(s: ResultsScope, id: string) {
    return this.move(s, id, ['draft'], 'under_review', {}, async (tx) => {
      await this.assertVisible(tx, s, id);
      const [m] = (
        await tx.execute<{ missing: number }>(sql`
        select count(*)::int as missing from exams e
        join exam_papers p on p.exam_id = e.id
        join class_enrolments en on en.class_id = e.class_id and en.session_id = e.session_id and en.status in ('enrolled', 'completed')
        left join exam_marks m on m.exam_id = e.id and m.subject_id = p.subject_id and m.student_user_id = en.student_user_id
        where e.id = ${id} and (m.student_user_id is null or (m.marks is null and not m.absent))`)
      ).rows;
      if ((m?.missing ?? 0) > 0) throw new AppError('RESULTS_INCOMPLETE', { missing: m?.missing });
    });
  }

  returnToDraft(a: Actor, id: string) {
    return this.move(a, id, ['under_review', 'approved'], 'draft', { approvedBy: null });
  }

  approve(a: Actor, id: string) {
    return this.move(a, id, ['under_review'], 'approved', { approvedBy: a.userId });
  }

  publish(a: Actor, id: string) {
    return this.move(a, id, ['approved'], 'published', {
      publishedBy: a.userId,
      publishedAt: new Date(),
    });
  }

  // ── Calculations ───────────────────────────────────────────────────────
  broadsheet(s: ResultsScope, examId: string) {
    return this.tenant(s, async (tx) => {
      await this.assertVisible(tx, s, examId);
      return this.compute(tx, examId);
    });
  }

  /** Broadsheet for a published exam, used by students and guardians (never drafts). */
  async compute(tx: Tx, examId: string): Promise<Broadsheet> {
    const [e] = (
      await tx.execute<{
        id: string;
        name: string;
        type: string;
        status: string;
        class_id: string;
        session_id: string;
        class_name: string;
        session_name: string;
      }>(sql`
      select e.id, e.name, e.type, e.status, e.class_id, e.session_id, c.name as class_name, x.name as session_name
      from exams e join classes c on c.id = e.class_id join academic_sessions x on x.id = e.session_id where e.id = ${examId}`)
    ).rows;
    if (!e) throw new AppError('RESOURCE_NOT_FOUND');
    const subjects = (
      await tx.execute<{ id: string; name: string; max_marks: number; pass_marks: number }>(sql`
      select s.id, s.name, p.max_marks, p.pass_marks from exam_papers p join subjects s on s.id = p.subject_id where p.exam_id = ${examId} order by s.name`)
    ).rows.map((x) => ({ id: x.id, name: x.name, maxMarks: x.max_marks, passMarks: x.pass_marks }));
    // Who is on the sheet. While marks are being entered, everyone in the class. Once the exam
    // has moved on, exactly the students who have marks (or an absence) recorded for it: someone
    // who joined later is not in the exam, and someone who has since moved class or left still is.
    const students = (
      await tx.execute<{ user_id: string; name: string; roll_no: string | null }>(sql`
      select u.id as user_id, u.display_name as name, en.roll_no
      from users u
      left join class_enrolments en on en.student_user_id = u.id and en.class_id = ${e.class_id} and en.session_id = ${e.session_id}
      where exists (select 1 from exam_marks m where m.exam_id = ${examId} and m.student_user_id = u.id)
         or (${e.status === 'draft'} and en.status in ('enrolled', 'completed'))
      order by nullif(regexp_replace(en.roll_no, '\\D', '', 'g'), '')::int nulls last, u.display_name`)
    ).rows;
    const marks = (
      await tx.execute<{
        student_user_id: string;
        subject_id: string;
        marks: string | null;
        absent: boolean;
      }>(sql`
      select student_user_id, subject_id, marks::text, absent from exam_marks where exam_id = ${examId}`)
    ).rows;
    const bands = await this.bands(tx);
    const max = subjects.reduce((n, x) => n + x.maxMarks, 0);
    const rows = students.map((st) => {
      const mm: Record<string, { marks: number | null; absent: boolean }> = {};
      let total = 0;
      let passed = subjects.length > 0;
      for (const sub of subjects) {
        const m = marks.find((x) => x.student_user_id === st.user_id && x.subject_id === sub.id);
        const v = m?.marks == null ? null : Number(m.marks);
        mm[sub.id] = { marks: v, absent: m?.absent ?? false };
        total += v ?? 0;
        if (v === null || v < sub.passMarks) passed = false;
      }
      const percent = max ? Math.round((total / max) * 10000) / 100 : 0;
      return {
        userId: st.user_id,
        name: st.name,
        rollNo: st.roll_no,
        marks: mm,
        total,
        max,
        percent,
        grade: gradeFor(percent, bands),
        position: 0,
        passed,
      };
    });
    const positions = rank(rows.map((r) => r.total));
    rows.forEach((r, i) => {
      r.position = positions[i] as number;
    });
    rows.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
    return {
      exam: {
        id: e.id,
        name: e.name,
        type: e.type,
        status: e.status,
        className: e.class_name,
        sessionName: e.session_name,
      },
      subjects,
      rows,
    };
  }

  /** Staff view of one student's report card for an exam, with remarks, attendance and skills. */
  reportCard(s: ResultsScope, examId: string, studentUserId: string) {
    return this.tenant(s, async (tx) => {
      await this.assertVisible(tx, s, examId);
      return this.cardFor(tx, examId, studentUserId);
    });
  }

  async cardFor(tx: Tx, examId: string, studentUserId: string) {
    const b = await this.compute(tx, examId);
    const row = b.rows.find((r) => r.userId === studentUserId);
    if (!row) throw new AppError('RESOURCE_NOT_FOUND');
    const [meta] = (
      await tx.execute<{ term_id: string | null; session_id: string; class_id: string }>(
        sql`select term_id, session_id, class_id from exams where id = ${examId}`,
      )
    ).rows;
    const remarks = (
      await tx.execute<{ category: string; remark: string; author: string }>(sql`
      select r.category, r.remark, u.display_name as author from teacher_remarks r join users u on u.id = r.author_user_id
      where r.student_user_id = ${studentUserId} and r.session_id = ${meta?.session_id} and (r.term_id is null or r.term_id is not distinct from ${meta?.term_id ?? null}) order by r.created_at`)
    ).rows;
    const [att] = (
      await tx.execute<{ present: number; total: number }>(sql`
      select count(*) filter (where status in ('present', 'late'))::int as present, count(*)::int as total from class_attendance where student_user_id = ${studentUserId} and class_id = ${meta?.class_id}`)
    ).rows;
    const skills = meta?.term_id
      ? (
          await tx.execute<{
            name: string;
            rating: number;
            max_rating: number;
            comment: string | null;
          }>(sql`
          select k.name, r.rating, k.max_rating, r.comment from aptitude_ratings r join aptitude_skills k on k.id = r.skill_id
          where r.student_user_id = ${studentUserId} and r.term_id = ${meta.term_id} order by k.name`)
        ).rows
      : [];
    const [school] = (
      await tx.execute<{ name: string; address: string | null; phone: string | null }>(sql`
      select coalesce(s.display_name, i.legal_name) as name, s.address, s.phone from institutions i left join institution_settings s on s.institution_id = i.id where i.id = (select institution_id from exams where id = ${examId})`)
    ).rows;
    return {
      school: school ?? null,
      exam: b.exam,
      subjects: b.subjects,
      result: row,
      classSize: b.rows.length,
      attendance: {
        present: att?.present ?? 0,
        total: att?.total ?? 0,
        percent: att?.total ? Math.round((100 * att.present) / att.total) : null,
      },
      remarks: remarks.map((r) => ({ category: r.category, remark: r.remark, author: r.author })),
      skills: skills.map((k) => ({
        name: k.name,
        rating: k.rating,
        maxRating: k.max_rating,
        comment: k.comment,
      })),
    };
  }

  /** Published results only, for the student themself or their guardians (ids come from the session). */
  forStudents(a: Actor, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{ exam_id: string; student_user_id: string }>(sql`
        select distinct e.id as exam_id, m.student_user_id from exams e
        join exam_marks m on m.exam_id = e.id
        where e.status = 'published' and m.student_user_id in (${sql.join(
          studentIds.map((i) => sql`${i}`),
          sql`, `,
        )})
        order by exam_id`); // uuid v7: oldest exam first, so the last card is the latest
      return Promise.all(
        r.rows.map((x) =>
          this.cardFor(tx, x.exam_id, x.student_user_id).then((c) => ({
            studentUserId: x.student_user_id,
            ...c,
          })),
        ),
      );
    });
  }

  // ── Gradebook ──────────────────────────────────────────────────────────
  gradebook(s: ResultsScope, classId: string) {
    return this.tenant(s, async (tx) => {
      const ex = (
        await tx.execute<{ id: string; name: string; status: string }>(
          sql`select id, name, status from exams where class_id = ${classId} order by created_at`,
        )
      ).rows;
      const visible: typeof ex = [];
      for (const e of ex) {
        try {
          await this.assertVisible(tx, s, e.id);
          visible.push(e);
        } catch {
          /* not this teacher's exam */
        }
      }
      const sheets = await Promise.all(visible.map((e) => this.compute(tx, e.id)));
      const students = new Map<string, string>();
      for (const sh of sheets) for (const r of sh.rows) students.set(r.userId, r.name);
      return {
        exams: visible.map((e) => ({ id: e.id, name: e.name, status: e.status })),
        rows: [...students.entries()]
          .map(([userId, name]) => ({
            userId,
            name,
            cells: sheets.map((sh) => {
              const r = sh.rows.find((x) => x.userId === userId);
              return r
                ? {
                    examId: sh.exam.id,
                    total: r.total,
                    max: r.max,
                    percent: r.percent,
                    grade: r.grade,
                  }
                : null;
            }),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    });
  }
}
