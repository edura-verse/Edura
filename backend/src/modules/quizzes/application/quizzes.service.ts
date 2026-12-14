import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { recordAudit } from '../../../platform/audit/audit.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { assessments } from '../../assessments/infrastructure/schema.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { assertCourse, type Scope } from '../../courses/application/courses.service.js';
import { mediaKinds } from '../../files/application/files.service.js';
import { questionBank, quizAssignees, quizQuestions, quizzes } from '../infrastructure/schema.js';
import { isScorable, parseBody, type QuestionType } from './question-types.js';
import { countedAttempts, finalizeExpired, iso } from './quiz-attempts.js';

export interface QuestionInput {
  /** The editor's own handle, used only to say which passage a question sits under. */
  ref: string;
  parentRef?: string | null;
  type: QuestionType;
  prompt: string;
  body: unknown;
  points: number;
  explanation?: string | null;
  mediaFileId?: string | null;
  skill?: string | null;
}

export interface QuizSettings {
  instructions?: string | null;
  opensAt?: string | null;
  closesAt?: string | null;
  durationMinutes?: number | null;
  maxAttempts: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  scoring: 'highest' | 'latest' | 'first';
  showAnswers: boolean;
  /** Empty or absent means every student in the course. */
  studentIds?: string[];
}

export interface MarkInput {
  marks: { questionId: string; points: number; feedback?: string | null }[];
  feedback?: string | null;
}

const issues = (path: string, e: unknown) =>
  e instanceof ZodError
    ? [{ path, message: e.issues.map((i) => i.message).join('; ') }]
    : [{ path, message: 'invalid' }];

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Teacher side of online quizzes: build, publish to students, mark, analyse. */
@Injectable()
export class QuizzesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(s: Scope, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(s), fn);
  }

  /** The assessment (and so the course) must be one this teacher may use; otherwise "not found". */
  private async loadAssessment(tx: Tx, s: Scope, assessmentId: string) {
    const [a] = await tx.select().from(assessments).where(eq(assessments.id, assessmentId));
    if (!a) throw new AppError('RESOURCE_NOT_FOUND');
    const course = await assertCourse(tx, s, a.courseId);
    return { ...a, courseName: course.name };
  }

  private async loadQuiz(tx: Tx, assessmentId: string) {
    const [q] = await tx.select().from(quizzes).where(eq(quizzes.assessmentId, assessmentId));
    return q ?? null;
  }

  private async requireQuiz(tx: Tx, s: Scope, assessmentId: string) {
    const a = await this.loadAssessment(tx, s, assessmentId);
    const quiz = await this.loadQuiz(tx, assessmentId);
    if (!quiz) throw new AppError('RESOURCE_NOT_FOUND');
    return { a, quiz };
  }

  private async attemptCount(tx: Tx, quizId: string) {
    const r = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from quiz_attempts where quiz_id = ${quizId}`,
    );
    return r.rows[0]?.n ?? 0;
  }

  // ── Authoring ──────────────────────────────────────────────────────────

  /** Everything the quiz builder needs, solutions included (teachers only). */
  get(s: Scope, assessmentId: string) {
    return this.tenant(s, async (tx) => {
      const a = await this.loadAssessment(tx, s, assessmentId);
      const quiz = await this.loadQuiz(tx, assessmentId);
      const students = (
        await tx.execute<{ user_id: string; name: string }>(sql`
          select e.student_user_id as user_id, u.display_name as name
          from enrollments e join users u on u.id = e.student_user_id
          where e.course_id = ${a.courseId} order by u.display_name`)
      ).rows.map((x) => ({ userId: x.user_id, name: x.name }));
      const assessment = {
        id: a.id,
        title: a.title,
        kind: a.kind,
        totalMarks: a.totalMarks,
        published: a.published,
        courseId: a.courseId,
        courseName: a.courseName,
      };
      if (!quiz) return { assessment, quiz: null, questions: [], students };
      const questions = (
        await tx
          .select()
          .from(quizQuestions)
          .where(eq(quizQuestions.quizId, quiz.id))
          .orderBy(quizQuestions.position)
      ).map((q) => ({
        id: q.id,
        parentId: q.parentId,
        type: q.type,
        prompt: q.prompt,
        body: q.body,
        points: q.points,
        explanation: q.explanation,
        mediaFileId: q.mediaFileId,
        skill: q.skill,
      }));
      const kinds = await mediaKinds(
        tx,
        questions.map((q) => q.mediaFileId),
      );
      const assigneeIds = (
        await tx
          .select({ id: quizAssignees.studentUserId })
          .from(quizAssignees)
          .where(eq(quizAssignees.quizId, quiz.id))
      ).map((x) => x.id);
      return {
        assessment,
        quiz: {
          id: quiz.id,
          status: quiz.status,
          instructions: quiz.instructions,
          opensAt: quiz.opensAt?.toISOString() ?? null,
          closesAt: quiz.closesAt?.toISOString() ?? null,
          durationMinutes: quiz.durationMinutes,
          maxAttempts: quiz.maxAttempts,
          shuffleQuestions: quiz.shuffleQuestions,
          shuffleOptions: quiz.shuffleOptions,
          scoring: quiz.scoring,
          showAnswers: quiz.showAnswers,
          assigneeIds,
          attempts: await this.attemptCount(tx, quiz.id),
        },
        questions: questions.map((q) => ({
          ...q,
          mediaKind: q.mediaFileId ? (kinds.get(q.mediaFileId) ?? null) : null,
        })),
        students,
      };
    });
  }

  /** Creates the quiz around an assessment on first save; later saves change its settings. */
  saveSettings(s: Scope, assessmentId: string, input: QuizSettings) {
    return this.tenant(s, async (tx) => {
      const a = await this.loadAssessment(tx, s, assessmentId);
      if (a.kind !== 'quiz' && a.kind !== 'test') throw new AppError('QUIZ_NOT_A_QUIZ');
      if (a.published) throw new AppError('ASSESSMENT_PUBLISHED');
      if (input.studentIds?.length) {
        const enrolled = new Set(
          (
            await tx.execute<{ student_user_id: string }>(
              sql`select student_user_id from enrollments where course_id = ${a.courseId}`,
            )
          ).rows.map((r) => r.student_user_id),
        );
        if (input.studentIds.some((id) => !enrolled.has(id))) {
          throw new AppError('VALIDATION_FAILED', [
            { path: 'studentIds', message: 'a chosen student is not in this course' },
          ]);
        }
      }
      const values = {
        instructions: input.instructions?.trim() || null,
        opensAt: input.opensAt ? new Date(input.opensAt) : null,
        closesAt: input.closesAt ? new Date(input.closesAt) : null,
        durationMinutes: input.durationMinutes ?? null,
        maxAttempts: input.maxAttempts,
        shuffleQuestions: input.shuffleQuestions,
        shuffleOptions: input.shuffleOptions,
        scoring: input.scoring,
        showAnswers: input.showAnswers,
      };
      const existing = await this.loadQuiz(tx, assessmentId);
      let quizId: string;
      if (existing) {
        quizId = existing.id;
        await tx
          .update(quizzes)
          .set({ ...values, updatedAt: sql`now()` })
          .where(eq(quizzes.id, quizId));
      } else {
        const [created] = await tx
          .insert(quizzes)
          .values({
            institutionId: s.institutionId,
            campusId: a.campusId,
            assessmentId,
            createdBy: s.userId,
            ...values,
          })
          .returning({ id: quizzes.id });
        if (!created) throw new Error('quiz insert failed');
        quizId = created.id;
      }
      await tx.delete(quizAssignees).where(eq(quizAssignees.quizId, quizId));
      if (input.studentIds?.length) {
        await tx.insert(quizAssignees).values(
          [...new Set(input.studentIds)].map((studentUserId) => ({
            institutionId: s.institutionId,
            campusId: a.campusId,
            quizId,
            studentUserId,
          })),
        );
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'quiz.settings_saved',
        entityType: 'quiz',
        entityId: quizId,
      });
      return { id: quizId };
    });
  }

  /**
   * Replaces the whole question list. Refused once anyone has attempted the quiz, so marks can
   * never be computed against questions that changed underneath them.
   */
  saveQuestions(s: Scope, assessmentId: string, input: QuestionInput[]) {
    return this.tenant(s, async (tx) => {
      const { a, quiz } = await this.requireQuiz(tx, s, assessmentId);
      if (a.published) throw new AppError('ASSESSMENT_PUBLISHED');
      if (await this.attemptCount(tx, quiz.id)) throw new AppError('QUIZ_HAS_ATTEMPTS');

      const problems: { path: string; message: string }[] = [];
      const refs = new Map<string, { index: number; type: QuestionType }>();
      const children = new Map<string, number>();
      input.forEach((q, i) => {
        if (refs.has(q.ref))
          problems.push({ path: `questions.${i}.ref`, message: 'duplicate ref' });
        refs.set(q.ref, { index: i, type: q.type });
        try {
          parseBody(q.type, q.body);
        } catch (e) {
          problems.push(...issues(`questions.${i}.body`, e));
        }
        if (q.parentRef) {
          const parent = refs.get(q.parentRef);
          if (!parent || parent.index >= i || parent.type !== 'passage') {
            problems.push({
              path: `questions.${i}.parentRef`,
              message: 'must name a passage listed earlier',
            });
          } else if (q.type === 'passage') {
            problems.push({
              path: `questions.${i}.type`,
              message: 'a passage cannot sit in a passage',
            });
          } else {
            children.set(q.parentRef, (children.get(q.parentRef) ?? 0) + 1);
          }
        }
      });
      input.forEach((q, i) => {
        if (isScorable(q.type) && q.points < 1) {
          problems.push({
            path: `questions.${i}.points`,
            message: 'a question needs at least 1 point',
          });
        }
        if (q.type === 'passage' && !children.get(q.ref)) {
          problems.push({
            path: `questions.${i}`,
            message: 'a passage needs at least one question under it',
          });
        }
      });
      const kinds = await mediaKinds(
        tx,
        input.map((q) => q.mediaFileId),
      );
      input.forEach((q, i) => {
        if (!q.mediaFileId) return;
        const kind = kinds.get(q.mediaFileId);
        if (kind !== 'image' && kind !== 'audio') {
          problems.push({
            path: `questions.${i}.mediaFileId`,
            message: 'choose an uploaded image or audio file',
          });
        } else if (q.type === 'drawing' && kind !== 'image') {
          problems.push({
            path: `questions.${i}.mediaFileId`,
            message: 'a drawing can only sit on an image',
          });
        }
      });
      if (problems.length) throw new AppError('VALIDATION_FAILED', problems);

      const ids = new Map(input.map((q) => [q.ref, randomUUID()]));
      await tx.delete(quizQuestions).where(eq(quizQuestions.quizId, quiz.id));
      if (input.length) {
        await tx.insert(quizQuestions).values(
          input.map((q, i) => ({
            institutionId: s.institutionId,
            campusId: quiz.campusId,
            id: ids.get(q.ref) as string,
            quizId: quiz.id,
            parentId: q.parentRef ? (ids.get(q.parentRef) as string) : null,
            position: i,
            type: q.type,
            prompt: q.prompt.trim(),
            body: parseBody(q.type, q.body),
            points: isScorable(q.type) ? q.points : 0,
            explanation: q.explanation?.trim() || null,
            mediaFileId: q.mediaFileId ?? null,
            skill: q.skill?.trim() || null,
          })),
        );
      }
      const total = input.reduce((n, q) => n + (isScorable(q.type) ? q.points : 0), 0);
      // The assessment's total follows the questions so lists and report screens stay truthful.
      await tx
        .update(assessments)
        .set({ totalMarks: Math.max(1, total) })
        .where(eq(assessments.id, assessmentId));
      await tx.update(quizzes).set({ updatedAt: sql`now()` }).where(eq(quizzes.id, quiz.id));
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'quiz.questions_saved',
        entityType: 'quiz',
        entityId: quiz.id,
        meta: { count: input.length, totalPoints: total },
      });
      return { saved: input.length, totalMarks: Math.max(1, total) };
    });
  }

  /** Opens the quiz to students (and tells them). Re-opening a closed quiz does not notify again. */
  goLive(s: Scope, assessmentId: string) {
    return this.tenant(s, async (tx) => {
      const { a, quiz } = await this.requireQuiz(tx, s, assessmentId);
      if (a.published) throw new AppError('ASSESSMENT_PUBLISHED');
      if (quiz.status === 'live') return { status: 'live' as const };
      const qs = await tx.select().from(quizQuestions).where(eq(quizQuestions.quizId, quiz.id));
      const scorable = qs.filter((q) => isScorable(q.type as QuestionType));
      const problems: { path: string; message: string }[] = [];
      if (!scorable.length)
        problems.push({ path: 'questions', message: 'add at least one question' });
      if (scorable.some((q) => q.points < 1))
        problems.push({ path: 'questions', message: 'every question needs points' });
      if (quiz.closesAt && quiz.closesAt.getTime() <= Date.now()) {
        problems.push({ path: 'closesAt', message: 'the closing time is already past' });
      }
      if (problems.length) throw new AppError('QUIZ_INVALID', problems);

      const first = quiz.status === 'draft';
      await tx
        .update(quizzes)
        .set({ status: 'live', updatedAt: sql`now()` })
        .where(eq(quizzes.id, quiz.id));
      if (first) {
        const assigned = (
          await tx
            .select({ id: quizAssignees.studentUserId })
            .from(quizAssignees)
            .where(eq(quizAssignees.quizId, quiz.id))
        ).map((x) => x.id);
        const recipients = assigned.length
          ? assigned
          : (
              await tx.execute<{ student_user_id: string }>(
                sql`select student_user_id from enrollments where course_id = ${a.courseId}`,
              )
            ).rows.map((r) => r.student_user_id);
        await notifyUsers(tx, s.institutionId, recipients, {
          kind: 'quiz',
          title: `New quiz: ${a.title}`,
          body: `${a.courseName}: your teacher has opened a quiz.`,
          link: `/quizzes/${quiz.id}`,
          campusId: quiz.campusId,
        });
      }
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'quiz.live',
        entityType: 'quiz',
        entityId: quiz.id,
      });
      return { status: 'live' as const };
    });
  }

  /** No new attempts; tries still open are closed with what students saved. */
  close(s: Scope, assessmentId: string) {
    return this.tenant(s, async (tx) => {
      const { quiz } = await this.requireQuiz(tx, s, assessmentId);
      if (quiz.status === 'live') {
        await tx
          .update(quizzes)
          .set({ status: 'closed', updatedAt: sql`now()` })
          .where(eq(quizzes.id, quiz.id));
        await finalizeExpired(tx, { quizId: quiz.id });
        await recordAudit(tx, {
          institutionId: s.institutionId,
          actorUserId: s.userId,
          action: 'quiz.closed',
          entityType: 'quiz',
          entityId: quiz.id,
        });
      }
      return { status: 'closed' as const };
    });
  }

  // ── Attempts and marking ───────────────────────────────────────────────

  attempts(s: Scope, assessmentId: string) {
    return this.tenant(s, async (tx) => {
      const { a, quiz } = await this.requireQuiz(tx, s, assessmentId);
      await finalizeExpired(tx, { quizId: quiz.id });
      const rows = (
        await tx.execute<{
          id: string;
          student_user_id: string;
          name: string;
          attempt_no: number;
          status: string;
          score: number | null;
          pending: number;
          started_at: string;
          submitted_at: string | null;
          reason: string | null;
        }>(sql`
          select t.id, t.student_user_id, u.display_name as name, t.attempt_no, t.status, t.score::float8 as score,
            t.pending_manual as pending, ${iso('t.started_at')} as started_at, ${iso('t.submitted_at')} as submitted_at, t.submit_reason as reason
          from quiz_attempts t join users u on u.id = t.student_user_id
          where t.quiz_id = ${quiz.id} order by u.display_name, t.attempt_no`)
      ).rows;
      const counted = await countedAttempts(tx, quiz.id, quiz.scoring);
      const roster = (
        await tx.execute<{ user_id: string; name: string }>(sql`
          select e.student_user_id as user_id, u.display_name as name
          from enrollments e join users u on u.id = e.student_user_id
          where e.course_id = ${a.courseId}
            and (not exists (select 1 from quiz_assignees x where x.quiz_id = ${quiz.id})
                 or exists (select 1 from quiz_assignees x where x.quiz_id = ${quiz.id} and x.student_user_id = e.student_user_id))
          order by u.display_name`)
      ).rows;
      const started = new Set(rows.map((r) => r.student_user_id));
      return {
        assessment: { id: a.id, title: a.title, published: a.published, totalMarks: a.totalMarks },
        quiz: {
          id: quiz.id,
          status: quiz.status,
          scoring: quiz.scoring,
          maxAttempts: quiz.maxAttempts,
        },
        attempts: rows.map((r) => ({
          id: r.id,
          studentUserId: r.student_user_id,
          studentName: r.name,
          attemptNo: r.attempt_no,
          status: r.status,
          score: r.score,
          pendingManual: r.pending,
          startedAt: r.started_at,
          submittedAt: r.submitted_at,
          submitReason: r.reason,
          counts: counted.get(r.student_user_id)?.attemptId === r.id,
        })),
        notStarted: roster
          .filter((r) => !started.has(r.user_id))
          .map((r) => ({ userId: r.user_id, name: r.name })),
      };
    });
  }

  /** One attempt as the teacher marks it: every answer next to its question and solution. */
  review(s: Scope, attemptId: string) {
    return this.tenant(s, async (tx) => {
      const at = await this.attemptScope(tx, s, attemptId);
      await finalizeExpired(tx, { attemptId });
      const [t] = (
        await tx.execute<{
          status: string;
          score: number | null;
          pending: number;
          feedback: string | null;
          attempt_no: number;
          submit_reason: string | null;
        }>(
          sql`select status, score::float8 as score, pending_manual as pending, feedback, attempt_no, submit_reason from quiz_attempts where id = ${attemptId}`,
        )
      ).rows;
      const qs = await tx
        .select()
        .from(quizQuestions)
        .where(eq(quizQuestions.quizId, at.quizId))
        .orderBy(quizQuestions.position);
      const kinds = await mediaKinds(
        tx,
        qs.map((q) => q.mediaFileId),
      );
      const answers = new Map(
        (
          await tx.execute<{
            question_id: string;
            answer: unknown;
            points: number | null;
            auto: boolean;
            feedback: string | null;
          }>(
            sql`select question_id, answer, points::float8 as points, auto_marked as auto, feedback from quiz_answers where attempt_id = ${attemptId}`,
          )
        ).rows.map((r) => [r.question_id, r]),
      );
      return {
        attempt: {
          id: attemptId,
          attemptNo: t?.attempt_no,
          status: t?.status,
          score: t?.score ?? null,
          pendingManual: t?.pending ?? 0,
          feedback: t?.feedback ?? null,
          submitReason: t?.submit_reason ?? null,
        },
        student: { id: at.studentUserId, name: at.studentName },
        assessment: {
          id: at.assessmentId,
          title: at.title,
          published: at.published,
          totalMarks: at.totalMarks,
        },
        questions: qs.map((q) => {
          const r = answers.get(q.id);
          return {
            id: q.id,
            parentId: q.parentId,
            type: q.type,
            prompt: q.prompt,
            body: q.body,
            points: q.points,
            explanation: q.explanation,
            mediaFileId: q.mediaFileId,
            mediaKind: q.mediaFileId ? (kinds.get(q.mediaFileId) ?? null) : null,
            answer: r?.answer ?? null,
            awarded: r?.points ?? null,
            autoMarked: r?.auto ?? false,
            feedback: r?.feedback ?? null,
          };
        }),
      };
    });
  }

  /** The teacher's marks override automatic ones, until the results are published. */
  mark(s: Scope, attemptId: string, input: MarkInput) {
    return this.tenant(s, async (tx) => {
      const at = await this.attemptScope(tx, s, attemptId);
      if (at.published) throw new AppError('ASSESSMENT_PUBLISHED');
      await finalizeExpired(tx, { attemptId });
      const [cur] = (
        await tx.execute<{ status: string; campus_id: string }>(
          sql`select status, campus_id from quiz_attempts where id = ${attemptId} for update`,
        )
      ).rows;
      if (!cur || cur.status === 'in_progress') throw new AppError('QUIZ_ATTEMPTS_OPEN');

      const qs = new Map(
        (await tx.select().from(quizQuestions).where(eq(quizQuestions.quizId, at.quizId))).map(
          (q) => [q.id, q],
        ),
      );
      const problems: { path: string; message: string }[] = [];
      input.marks.forEach((m, i) => {
        const q = qs.get(m.questionId);
        if (!q || !isScorable(q.type as QuestionType))
          problems.push({ path: `marks.${i}.questionId`, message: 'not a question of this quiz' });
        else if (m.points > q.points)
          problems.push({ path: `marks.${i}.points`, message: `at most ${q.points}` });
      });
      if (problems.length) throw new AppError('VALIDATION_FAILED', problems);

      for (const m of input.marks) {
        await tx.execute(sql`
          insert into quiz_answers (institution_id, campus_id, attempt_id, question_id, answer, points, auto_marked, feedback, marked_by, marked_at)
          values (${s.institutionId}, ${cur.campus_id}, ${attemptId}, ${m.questionId}, 'null'::jsonb, ${round2(m.points)}, false, ${m.feedback?.trim() || null}, ${s.userId}, now())
          on conflict (attempt_id, question_id) do update set
            points = excluded.points, auto_marked = false, feedback = excluded.feedback,
            marked_by = excluded.marked_by, marked_at = excluded.marked_at`);
      }
      const [t] = (
        await tx.execute<{ pending: number; total: number }>(sql`
          select (select count(*)::int from quiz_questions q
                  where q.quiz_id = ${at.quizId} and q.type <> 'passage'
                    and not exists (select 1 from quiz_answers a where a.attempt_id = ${attemptId} and a.question_id = q.id and a.points is not null)) as pending,
                 coalesce((select sum(points) from quiz_answers where attempt_id = ${attemptId}), 0)::float8 as total`)
      ).rows;
      const pending = t?.pending ?? 0;
      await tx.execute(sql`
        update quiz_attempts set
          score = ${round2(t?.total ?? 0)}, pending_manual = ${pending},
          status = ${pending === 0 ? 'graded' : 'submitted'},
          feedback = ${input.feedback === undefined ? sql`feedback` : input.feedback?.trim() || null},
          graded_by = ${s.userId}, graded_at = case when ${pending === 0} then now() else null end
        where id = ${attemptId}`);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'quiz.attempt_marked',
        entityType: 'quiz_attempt',
        entityId: attemptId,
        meta: { marked: input.marks.length, pending },
      });
      return { score: round2(t?.total ?? 0), pendingManual: pending };
    });
  }

  /** The attempt, its quiz, student and course, if this teacher may see that course. */
  private async attemptScope(tx: Tx, s: Scope, attemptId: string) {
    const [r] = (
      await tx.execute<{
        quiz_id: string;
        student_user_id: string;
        student_name: string;
        assessment_id: string;
        title: string;
        published: boolean;
        total_marks: number;
        course_id: string;
      }>(sql`
        select t.quiz_id, t.student_user_id, u.display_name as student_name, a.id as assessment_id,
               a.title, a.published, a.total_marks, a.course_id
        from quiz_attempts t
        join quizzes q on q.id = t.quiz_id
        join assessments a on a.id = q.assessment_id
        join users u on u.id = t.student_user_id
        where t.id = ${attemptId}`)
    ).rows;
    if (!r) throw new AppError('RESOURCE_NOT_FOUND');
    await assertCourse(tx, s, r.course_id);
    return {
      quizId: r.quiz_id,
      studentUserId: r.student_user_id,
      studentName: r.student_name,
      assessmentId: r.assessment_id,
      title: r.title,
      published: r.published,
      totalMarks: r.total_marks,
    };
  }

  // ── Analytics ──────────────────────────────────────────────────────────

  /** Every figure is computed from the real attempts and answers; nothing is estimated. */
  analytics(s: Scope, assessmentId: string) {
    return this.tenant(s, async (tx) => {
      const { a, quiz } = await this.requireQuiz(tx, s, assessmentId);
      await finalizeExpired(tx, { quizId: quiz.id });
      const roster =
        (
          await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from enrollments e
          where e.course_id = ${a.courseId}
            and (not exists (select 1 from quiz_assignees x where x.quiz_id = ${quiz.id})
                 or exists (select 1 from quiz_assignees x where x.quiz_id = ${quiz.id} and x.student_user_id = e.student_user_id))`)
        ).rows[0]?.n ?? 0;
      const counted = await countedAttempts(tx, quiz.id, quiz.scoring);
      const scores = [...counted.values()].map((c) => c.score).sort((x, y) => x - y);
      const total = Math.max(1, a.totalMarks);
      const median = scores.length
        ? scores.length % 2
          ? (scores[(scores.length - 1) / 2] as number)
          : ((scores[scores.length / 2 - 1] as number) + (scores[scores.length / 2] as number)) / 2
        : null;
      // Ten-percent bands: 0-9%, 10-19%, ... 90-100%.
      const bands = Array.from({ length: 10 }, (_, i) => ({
        from: i * 10,
        to: i === 9 ? 100 : i * 10 + 9,
        students: 0,
      }));
      for (const sc of scores) {
        const pct = Math.min(100, Math.max(0, (sc / total) * 100));
        (bands[Math.min(9, Math.floor(pct / 10))] as { students: number }).students++;
      }
      const status = (
        await tx.execute<{ started: number; in_progress: number; submitted: number }>(sql`
          select count(distinct student_user_id)::int as started,
                 count(distinct student_user_id) filter (where status = 'in_progress')::int as in_progress,
                 count(*) filter (where status = 'submitted')::int as submitted
          from quiz_attempts where quiz_id = ${quiz.id}`)
      ).rows[0];

      const qs = await tx
        .select()
        .from(quizQuestions)
        .where(eq(quizQuestions.quizId, quiz.id))
        .orderBy(quizQuestions.position);
      const answers = (
        await tx.execute<{ question_id: string; answer: unknown; points: number | null }>(sql`
          select a.question_id, a.answer, a.points::float8 as points
          from quiz_answers a join quiz_attempts t on t.id = a.attempt_id
          where t.quiz_id = ${quiz.id} and t.status <> 'in_progress'`)
      ).rows;
      const byQuestion = new Map<string, { answer: unknown; points: number | null }[]>();
      for (const r of answers)
        byQuestion.set(r.question_id, [...(byQuestion.get(r.question_id) ?? []), r]);

      const questions = qs
        .filter((q) => isScorable(q.type as QuestionType))
        .map((q) => {
          const rows = byQuestion.get(q.id) ?? [];
          const marked = rows.filter((r) => r.points !== null);
          const answered = rows.filter((r) => !isEmptyAnswer(r.answer));
          const earned = marked.reduce((n, r) => n + (r.points ?? 0), 0);
          let distractors:
            | { id: string; text: string; chosen: number; correct: boolean }[]
            | undefined;
          const body = q.body as {
            options?: { id: string; text: string }[];
            correctId?: string;
            correctIds?: string[];
          };
          if ((q.type === 'mcq' || q.type === 'multi') && body.options) {
            const correct = new Set(q.type === 'mcq' ? [body.correctId] : body.correctIds);
            distractors = body.options.map((o) => ({
              id: o.id,
              text: o.text,
              correct: correct.has(o.id),
              chosen: answered.filter((r) =>
                Array.isArray(r.answer) ? r.answer.includes(o.id) : r.answer === o.id,
              ).length,
            }));
          }
          return {
            id: q.id,
            type: q.type,
            prompt: q.prompt,
            points: q.points,
            attempts: rows.length,
            answered: answered.length,
            skipped: rows.length - answered.length,
            // Share of the available marks the class earned on this question (0-100).
            percentCorrect:
              marked.length && q.points
                ? round2((earned / (marked.length * q.points)) * 100)
                : null,
            awaitingMarking: rows.length - marked.length,
            distractors,
          };
        });

      return {
        assessment: { id: a.id, title: a.title, totalMarks: a.totalMarks, published: a.published },
        quiz: { id: quiz.id, status: quiz.status, scoring: quiz.scoring },
        participation: {
          enrolled: roster,
          started: status?.started ?? 0,
          completed: counted.size,
          inProgress: status?.in_progress ?? 0,
          awaitingMarking: status?.submitted ?? 0,
        },
        scores: {
          count: scores.length,
          average: scores.length ? round2(scores.reduce((n, x) => n + x, 0) / scores.length) : null,
          median: median === null ? null : round2(median),
          highest: scores.length ? (scores[scores.length - 1] as number) : null,
          lowest: scores.length ? (scores[0] as number) : null,
          distribution: bands,
        },
        questions,
      };
    });
  }

  // ── Question bank ──────────────────────────────────────────────────────

  listBank(s: Scope, f: { subjectId?: string; type?: QuestionType; q?: string }) {
    return this.tenant(s, async (tx) => {
      const r = await tx.execute<{
        id: string;
        type: string;
        prompt: string;
        body: unknown;
        points: number;
        explanation: string | null;
        tags: string[];
        subject_id: string | null;
        subject: string | null;
        media_file_id: string | null;
        media_kind: string | null;
        skill: string | null;
        difficulty: string | null;
        owner: string;
        owner_id: string;
      }>(sql`
        select b.id, b.type, b.prompt, b.body, b.points, b.explanation, b.tags, b.subject_id, sj.name as subject, b.media_file_id, (select kind from files f where f.id = b.media_file_id) as media_kind, b.skill, b.difficulty,
               u.display_name as owner, b.owner_user_id as owner_id
        from question_bank b join users u on u.id = b.owner_user_id left join subjects sj on sj.id = b.subject_id
        where not b.archived
          ${f.subjectId ? sql`and b.subject_id = ${f.subjectId}` : sql``}
          ${f.type ? sql`and b.type = ${f.type}` : sql``}
          ${f.q ? sql`and b.prompt ilike ${`%${f.q.replace(/[%_\\]/g, '\\$&')}%`}` : sql``}
        order by b.created_at desc limit 200`);
      return r.rows.map((x) => ({
        id: x.id,
        type: x.type,
        prompt: x.prompt,
        body: x.body,
        points: x.points,
        explanation: x.explanation,
        tags: x.tags,
        subjectId: x.subject_id,
        subject: x.subject,
        mediaFileId: x.media_file_id,
        mediaKind: x.media_kind,
        skill: x.skill,
        difficulty: x.difficulty,
        owner: x.owner,
        mine: x.owner_id === s.userId,
      }));
    });
  }

  addToBank(
    s: Scope,
    input: {
      type: QuestionType;
      prompt: string;
      body: unknown;
      points: number;
      explanation?: string | null;
      subjectId?: string | null;
      mediaFileId?: string | null;
      skill?: string | null;
      difficulty?: 'easy' | 'medium' | 'hard' | null;
      tags?: string[];
    },
  ) {
    return this.tenant(s, async (tx) => {
      let body: unknown;
      try {
        body = parseBody(input.type, input.body);
      } catch (e) {
        throw new AppError('VALIDATION_FAILED', issues('body', e));
      }
      if (input.type === 'passage') {
        throw new AppError('VALIDATION_FAILED', [
          { path: 'type', message: 'a passage cannot be banked on its own' },
        ]);
      }
      const campusId = 'campusId' in s.campus ? s.campus.campusId : undefined;
      if (!campusId) throw new AppError('CAMPUS_NOT_SELECTED');
      const [row] = await tx
        .insert(questionBank)
        .values({
          institutionId: s.institutionId,
          campusId,
          ownerUserId: s.userId,
          subjectId: input.subjectId ?? null,
          mediaFileId: input.mediaFileId ?? null,
          skill: input.skill?.trim() || null,
          difficulty: input.difficulty ?? null,
          type: input.type,
          prompt: input.prompt.trim(),
          body,
          points: input.points,
          explanation: input.explanation?.trim() || null,
          tags: [...new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 10),
        })
        .returning({ id: questionBank.id });
      return { id: row?.id };
    });
  }

  /** Archive, never delete: an owner removes their own; administrators (all) any. */
  archiveBank(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const [row] = await tx.select().from(questionBank).where(eq(questionBank.id, id));
      if (!row || (!s.all && row.ownerUserId !== s.userId))
        throw new AppError('RESOURCE_NOT_FOUND');
      await tx
        .update(questionBank)
        .set({ archived: true })
        .where(and(eq(questionBank.id, id)));
    });
  }
}

const isEmptyAnswer = (a: unknown): boolean => {
  if (a === null || a === undefined) return true;
  if (typeof a === 'string') return a.trim() === '';
  if (Array.isArray(a)) return a.length === 0;
  if (typeof a === 'object') return Object.values(a as object).every(isEmptyAnswer);
  return false;
};
