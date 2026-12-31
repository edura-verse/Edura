import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { assertCourse, type Scope } from '../../courses/application/courses.service.js';
import { prepareQuizPublish } from '../../quizzes/application/quiz-results.js';
import { assessments, results } from '../infrastructure/schema.js';

export type Kind = 'assignment' | 'quiz' | 'test' | 'exam';

@Injectable()
export class AssessmentsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(s: Scope, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(s), fn);
  }

  list(s: Scope) {
    return this.tenant(s, async (tx) => {
      const r = await tx.execute<{
        id: string;
        title: string;
        kind: Kind;
        total_marks: number;
        due_on: string | null;
        published: boolean;
        course_id: string;
        course: string;
        class_name: string | null;
        section_name: string | null;
        enrolled: number;
        graded: number;
      }>(sql`
        select a.id, a.title, a.kind, a.total_marks, a.due_on::text as due_on, a.published,
          c.id as course_id, c.name as course, cl.name as class_name, sec.name as section_name,
          (select count(*)::int from enrollments e where e.course_id = a.course_id) as enrolled,
          (select count(*)::int from results r where r.assessment_id = a.id and r.marks is not null) as graded
        from assessments a join courses c on c.id = a.course_id
        left join classes cl on cl.id = c.class_id
        left join sections sec on sec.id = cl.section_id
        ${s.all ? sql`` : sql`where c.teacher_user_id = ${s.userId}`}
        order by a.created_at desc`);
      return r.rows.map((x) => ({
        id: x.id,
        title: x.title,
        kind: x.kind,
        totalMarks: x.total_marks,
        dueOn: x.due_on,
        published: x.published,
        courseId: x.course_id,
        course: x.course,
        className: x.class_name,
        sectionName: x.section_name,
        enrolled: x.enrolled,
        graded: x.graded,
      }));
    });
  }

  create(
    s: Scope,
    input: { courseId: string; title: string; kind: Kind; totalMarks: number; dueOn?: string },
  ) {
    return this.tenant(s, async (tx) => {
      await assertCourse(tx, s, input.courseId);
      const [row] = await tx
        .insert(assessments)
        .values({
          institutionId: s.institutionId,
          courseId: input.courseId,
          title: input.title,
          kind: input.kind,
          totalMarks: input.totalMarks,
          dueOn: input.dueOn ?? null,
          createdBy: s.userId,
        })
        .returning({ id: assessments.id });
      if (!row) throw new Error('assessment insert failed');
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'assessment.created',
        entityType: 'assessment',
        entityId: row.id,
      });
      return { id: row.id };
    });
  }

  get(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const a = await this.load(tx, s, id);
      const r = await tx.execute<{
        student_user_id: string;
        name: string;
        marks: number | null;
        remarks: string | null;
      }>(sql`
        select e.student_user_id, u.display_name as name, r.marks::float8 as marks, r.remarks
        from enrollments e
        join users u on u.id = e.student_user_id
        left join results r on r.assessment_id = ${id} and r.student_user_id = e.student_user_id
        where e.course_id = ${a.courseId} order by u.display_name`);
      const [cls] = (
        await tx.execute<{ id: string; name: string; section_name: string | null }>(sql`
          select cl.id, cl.name, sec.name as section_name from courses c
          join classes cl on cl.id = c.class_id
          left join sections sec on sec.id = cl.section_id
          where c.id = ${a.courseId}`)
      ).rows;
      // A course keeps its own list, so say who of its class is not on it (the screen offers to add them).
      const missing = cls
        ? (
            await tx.execute<{ student_user_id: string }>(sql`
              select ce.student_user_id from class_enrolments ce
              join academic_sessions y on y.id = ce.session_id and y.is_current
              join memberships m on m.user_id = ce.student_user_id and m.status = 'active'
              where ce.class_id = ${cls.id} and ce.status = 'enrolled'
                and not exists (select 1 from enrollments e
                  where e.course_id = ${a.courseId} and e.student_user_id = ce.student_user_id)`)
          ).rows.map((x) => x.student_user_id)
        : [];
      return {
        id: a.id,
        title: a.title,
        kind: a.kind,
        totalMarks: a.totalMarks,
        dueOn: a.dueOn,
        published: a.published,
        course: { id: a.courseId, name: a.courseName },
        class: cls ? { id: cls.id, name: cls.name, sectionName: cls.section_name } : null,
        classStudentsNotInCourse: missing,
        students: r.rows.map((x) => ({
          studentUserId: x.student_user_id,
          name: x.name,
          marks: x.marks,
          remarks: x.remarks,
        })),
      };
    });
  }

  /** Title, total and date. Published results are fixed, and so is the total of an online quiz. */
  update(s: Scope, id: string, p: { title?: string; totalMarks?: number; dueOn?: string | null }) {
    return this.tenant(s, async (tx) => {
      const a = await this.load(tx, s, id);
      if (a.published) throw new AppError('ASSESSMENT_PUBLISHED');
      if (p.totalMarks !== undefined && p.totalMarks !== a.totalMarks) {
        const [use] = (
          await tx.execute<{ quiz: boolean; highest: number | null }>(sql`
            select exists (select 1 from quizzes where assessment_id = ${id}) as quiz,
              (select max(marks)::float8 from results where assessment_id = ${id}) as highest`)
        ).rows;
        if (use?.quiz)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'totalMarks', message: 'the questions of the online quiz set the total' },
          ]);
        if ((use?.highest ?? 0) > p.totalMarks)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'totalMarks', message: `a student already has ${use?.highest} marks` },
          ]);
      }
      await tx
        .update(assessments)
        .set({
          title: p.title ?? a.title,
          totalMarks: p.totalMarks ?? a.totalMarks,
          dueOn: p.dueOn === undefined ? a.dueOn : p.dueOn,
        })
        .where(eq(assessments.id, id));
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'assessment.updated',
        entityType: 'assessment',
        entityId: id,
      });
    });
  }

  /**
   * Deletes a draft with its marks and its unused quiz. Refused once students can see it, have
   * attempted the quiz, or a lesson uses it: those are records of what happened.
   */
  remove(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const a = await this.load(tx, s, id);
      if (a.published) throw new AppError('ASSESSMENT_PUBLISHED');
      const [use] = (
        await tx.execute<{ attempts: boolean; lesson: boolean }>(sql`
          select exists (select 1 from quiz_attempts t join quizzes q on q.id = t.quiz_id
                          where q.assessment_id = ${id}) as attempts,
            exists (select 1 from lesson_blocks where assessment_id = ${id}) as lesson`)
      ).rows;
      if (use?.attempts) throw new AppError('ASSESSMENT_HAS_ATTEMPTS');
      if (use?.lesson) throw new AppError('ASSESSMENT_IN_LESSON');
      const quiz = sql`(select id from quizzes where assessment_id = ${id})`;
      await tx.execute(sql`delete from results where assessment_id = ${id}`);
      await tx.execute(sql`delete from review_items where question_id in
        (select id from quiz_questions where quiz_id in ${quiz})`);
      await tx.execute(sql`delete from quiz_assignees where quiz_id in ${quiz}`);
      // Parts of a comprehension question point at their parent, so they go first.
      await tx.execute(
        sql`delete from quiz_questions where parent_id is not null and quiz_id in ${quiz}`,
      );
      await tx.execute(sql`delete from quiz_questions where quiz_id in ${quiz}`);
      await tx.execute(sql`delete from quizzes where assessment_id = ${id}`);
      await tx.delete(assessments).where(eq(assessments.id, id));
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'assessment.deleted',
        entityType: 'assessment',
        entityId: id,
        meta: { title: a.title },
      });
    });
  }

  saveResults(
    s: Scope,
    id: string,
    input: { studentUserId: string; marks: number | null; remarks?: string | null }[],
  ) {
    return this.tenant(s, async (tx) => {
      const a = await this.load(tx, s, id);
      if (a.published) throw new AppError('ASSESSMENT_PUBLISHED');
      if (input.some((x) => x.marks !== null && x.marks > a.totalMarks)) {
        throw new AppError('RESULT_MARKS_EXCEED_TOTAL');
      }
      const enrolled = new Set(
        (
          await tx.execute<{ student_user_id: string }>(
            sql`select student_user_id from enrollments where course_id = ${a.courseId}`,
          )
        ).rows.map((r) => r.student_user_id),
      );
      if (input.some((x) => !enrolled.has(x.studentUserId))) {
        throw new AppError('VALIDATION_FAILED', [
          { path: 'results', message: 'student not in this course' },
        ]);
      }
      if (input.length) {
        await tx
          .insert(results)
          .values(
            input.map((x) => ({
              institutionId: s.institutionId,
              assessmentId: id,
              courseId: a.courseId,
              studentUserId: x.studentUserId,
              marks: x.marks === null ? null : String(x.marks),
              remarks: x.remarks || null,
            })),
          )
          .onConflictDoUpdate({
            target: [results.assessmentId, results.studentUserId],
            set: {
              marks: sql`excluded.marks`,
              remarks: sql`excluded.remarks`,
              updatedAt: sql`now()`,
            },
          });
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'assessment.results_saved',
        entityType: 'assessment',
        entityId: id,
        meta: { count: input.length },
      });
      return { saved: input.length };
    });
  }

  /** The teacher's approval step: only published results are visible to students and guardians. */
  publish(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const a = await this.load(tx, s, id);
      if (!a.published) {
        // A quiz first turns its graded attempts into results (refused while any need marking).
        await prepareQuizPublish(tx, id);
        await tx.update(assessments).set({ published: true }).where(eq(assessments.id, id));
        await recordAudit(tx, {
          institutionId: s.institutionId,
          actorUserId: s.userId,
          action: 'assessment.published',
          entityType: 'assessment',
          entityId: id,
        });
      }
    });
  }

  /** Published results of the given students only. */
  forStudents(s: Scope, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    return this.tenant(s, async (tx) => {
      const r = await tx.execute<{
        student_user_id: string;
        student_name: string;
        id: string;
        title: string;
        kind: Kind;
        course: string;
        total_marks: number;
        marks: number;
        remarks: string | null;
      }>(sql`
        select r.student_user_id, su.display_name as student_name, a.id, a.title, a.kind, c.name as course,
               a.total_marks, r.marks::float8 as marks, r.remarks
        from results r
        join assessments a on a.id = r.assessment_id
        join courses c on c.id = a.course_id
        join users su on su.id = r.student_user_id
        where a.published and r.marks is not null
          and r.student_user_id in (${sql.join(
            studentIds.map((i) => sql`${i}`),
            sql`, `,
          )})
        order by a.created_at desc, su.display_name`);
      return r.rows.map((x) => ({
        studentUserId: x.student_user_id,
        studentName: x.student_name,
        id: x.id,
        title: x.title,
        kind: x.kind,
        course: x.course,
        totalMarks: x.total_marks,
        marks: x.marks,
        percent: Math.round((x.marks / x.total_marks) * 100),
        remarks: x.remarks,
      }));
    });
  }

  private async load(tx: Tx, s: Scope, id: string) {
    const [a] = await tx.select().from(assessments).where(eq(assessments.id, id));
    if (!a) throw new AppError('RESOURCE_NOT_FOUND');
    const c = await assertCourse(tx, s, a.courseId);
    return { ...a, courseName: c.name };
  }
}
