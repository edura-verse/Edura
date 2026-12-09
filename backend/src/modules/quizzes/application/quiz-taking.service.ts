import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import type { Actor } from '../../../platform/authz/actor.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { mediaKinds } from '../../files/application/files.service.js';
import {
  answerFromView,
  answerToView,
  isScorable,
  parseAnswer,
  type QuestionType,
  shuffled,
  viewFor,
} from './question-types.js';
import { finalizeExpired, GRACE_SECONDS, iso, submitAttempt } from './quiz-attempts.js';

type QRow = {
  id: string;
  parent_id: string | null;
  position: number;
  type: QuestionType;
  prompt: string;
  body: unknown;
  points: number;
  explanation: string | null;
  media_file_id: string | null;
};

/**
 * What a student can do with a quiz: see the ones assigned to them, start or resume an attempt,
 * save answers as they go, submit, and (once the teacher publishes) review. Every method acts on
 * the signed-in student's own rows; ids from the browser only ever select among those.
 */
@Injectable()
export class QuizTakingService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** The quiz, if it is live or closed and this student is enrolled and (when restricted) listed. */
  private async visibleQuiz(tx: Tx, a: Actor, quizId: string) {
    const [q] = (
      await tx.execute<{
        id: string;
        campus_id: string;
        status: string;
        instructions: string | null;
        opens_at: string | null;
        closes_at: string | null;
        duration_minutes: number | null;
        max_attempts: number;
        shuffle_questions: boolean;
        shuffle_options: boolean;
        show_answers: boolean;
        assessment_id: string;
        title: string;
        published: boolean;
        total_marks: number;
        course: string;
        before_open: boolean;
        after_close: boolean;
      }>(sql`
        select q.id, q.campus_id, q.status, q.instructions, ${iso('q.opens_at')} as opens_at, ${iso('q.closes_at')} as closes_at, q.duration_minutes,
               q.max_attempts, q.shuffle_questions, q.shuffle_options, q.show_answers,
               a.id as assessment_id, a.title, a.published, a.total_marks, c.name as course,
               (q.opens_at is not null and now() < q.opens_at) as before_open,
               (q.closes_at is not null and now() >= q.closes_at) as after_close
        from quizzes q
        join assessments a on a.id = q.assessment_id
        join courses c on c.id = a.course_id
        where q.id = ${quizId} and q.status in ('live', 'closed')
          and exists (select 1 from enrollments e where e.course_id = a.course_id and e.student_user_id = ${a.userId})
          and (not exists (select 1 from quiz_assignees x where x.quiz_id = q.id)
               or exists (select 1 from quiz_assignees x where x.quiz_id = q.id and x.student_user_id = ${a.userId}))`)
    ).rows;
    if (!q) throw new AppError('RESOURCE_NOT_FOUND');
    return q;
  }

  /** My quizzes, with where I am in each. A published mark is the official result row. */
  listMine(a: Actor) {
    return this.tenant(a, async (tx) => {
      await finalizeExpired(tx, { studentUserId: a.userId });
      const r = await tx.execute<{
        id: string;
        status: string;
        opens_at: string | null;
        closes_at: string | null;
        duration_minutes: number | null;
        max_attempts: number;
        title: string;
        course: string;
        published: boolean;
        total_marks: number;
        used: number;
        open_attempt: string | null;
        last_attempt: string | null;
        score: number | null;
      }>(sql`
        select q.id, q.status, ${iso('q.opens_at')} as opens_at, ${iso('q.closes_at')} as closes_at, q.duration_minutes, q.max_attempts,
               a.title, c.name as course, a.published, a.total_marks,
               (select count(*)::int from quiz_attempts t where t.quiz_id = q.id and t.student_user_id = ${a.userId}) as used,
               (select t.id from quiz_attempts t where t.quiz_id = q.id and t.student_user_id = ${a.userId} and t.status = 'in_progress') as open_attempt,
               (select t.id from quiz_attempts t where t.quiz_id = q.id and t.student_user_id = ${a.userId} order by t.attempt_no desc limit 1) as last_attempt,
               (select r.marks::float8 from results r where r.assessment_id = a.id and r.student_user_id = ${a.userId} and a.published) as score
        from quizzes q
        join assessments a on a.id = q.assessment_id
        join courses c on c.id = a.course_id
        where q.status in ('live', 'closed')
          and exists (select 1 from enrollments e where e.course_id = a.course_id and e.student_user_id = ${a.userId})
          and (not exists (select 1 from quiz_assignees x where x.quiz_id = q.id)
               or exists (select 1 from quiz_assignees x where x.quiz_id = q.id and x.student_user_id = ${a.userId}))
        order by (q.status = 'live') desc, coalesce(q.closes_at, a.created_at) desc`);
      return r.rows.map((x) => ({
        id: x.id,
        title: x.title,
        course: x.course,
        status: x.status,
        opensAt: x.opens_at,
        closesAt: x.closes_at,
        durationMinutes: x.duration_minutes,
        maxAttempts: x.max_attempts,
        attemptsUsed: x.used,
        openAttemptId: x.open_attempt,
        lastAttemptId: x.last_attempt,
        published: x.published,
        totalMarks: x.total_marks,
        score: x.score,
      }));
    });
  }

  /** The intro screen: rules of the quiz and my own attempts so far. */
  info(a: Actor, quizId: string) {
    return this.tenant(a, async (tx) => {
      const q = await this.visibleQuiz(tx, a, quizId);
      await finalizeExpired(tx, { quizId, studentUserId: a.userId });
      const attempts = (
        await tx.execute<{
          id: string;
          attempt_no: number;
          status: string;
          submitted_at: string | null;
          score: number | null;
        }>(sql`
          select id, attempt_no, status, ${iso('submitted_at')} as submitted_at, score::float8 as score
          from quiz_attempts where quiz_id = ${quizId} and student_user_id = ${a.userId} order by attempt_no`)
      ).rows;
      const open = attempts.find((t) => t.status === 'in_progress');
      let cannotStart: string | null = null;
      if (!open) {
        if (q.status !== 'live') cannotStart = 'QUIZ_NOT_LIVE';
        else if (q.before_open || q.after_close) cannotStart = 'QUIZ_NOT_OPEN';
        else if (attempts.length >= q.max_attempts) cannotStart = 'QUIZ_NO_ATTEMPTS_LEFT';
      }
      return {
        id: q.id,
        title: q.title,
        course: q.course,
        status: q.status,
        instructions: q.instructions,
        opensAt: q.opens_at,
        closesAt: q.closes_at,
        durationMinutes: q.duration_minutes,
        maxAttempts: q.max_attempts,
        totalMarks: q.total_marks,
        published: q.published,
        attempts: attempts.map((t) => ({
          id: t.id,
          attemptNo: t.attempt_no,
          status: t.status,
          submittedAt: t.submitted_at,
          // A score is shown only after the teacher publishes.
          score: q.published ? t.score : null,
        })),
        openAttemptId: open?.id ?? null,
        cannotStart,
      };
    });
  }

  /** Starts an attempt, or resumes the open one. Two clicks at once still make one attempt. */
  start(a: Actor, quizId: string) {
    return this.tenant(a, async (tx) => {
      const q = await this.visibleQuiz(tx, a, quizId);
      await finalizeExpired(tx, { quizId, studentUserId: a.userId });
      const open = await this.openAttempt(tx, quizId, a.userId);
      if (open) return { attemptId: open };

      if (q.status !== 'live') throw new AppError('QUIZ_NOT_LIVE');
      if (q.before_open || q.after_close) throw new AppError('QUIZ_NOT_OPEN');
      // Count and look for an open attempt in ONE statement (one snapshot): a second click that
      // committed after the check above is counted here and must be resumed, not refused.
      const [u] = (
        await tx.execute<{ n: number; open: string | null }>(
          sql`select count(*)::int as n, (array_agg(id) filter (where status = 'in_progress'))[1] as open
              from quiz_attempts where quiz_id = ${quizId} and student_user_id = ${a.userId}`,
        )
      ).rows;
      if (u?.open) return { attemptId: u.open };
      const used = u?.n ?? 0;
      if (used >= q.max_attempts) throw new AppError('QUIZ_NO_ATTEMPTS_LEFT');

      const created = await tx.execute<{ id: string }>(sql`
        insert into quiz_attempts (institution_id, campus_id, quiz_id, student_user_id, attempt_no, seed, due_at)
        select q.institution_id, q.campus_id, q.id, ${a.userId}, ${used + 1}, ${randomInt(1, 2_147_483_647)},
          case when q.duration_minutes is null then q.closes_at
               when q.closes_at is null then now() + make_interval(mins => q.duration_minutes)
               else least(now() + make_interval(mins => q.duration_minutes), q.closes_at) end
        from quizzes q where q.id = ${quizId}
        on conflict do nothing
        returning id`);
      const id = created.rows[0]?.id ?? (await this.openAttempt(tx, quizId, a.userId));
      if (!id) throw new AppError('RESOURCE_CONFLICT');
      return { attemptId: id };
    });
  }

  private async openAttempt(tx: Tx, quizId: string, userId: string) {
    const r = await tx.execute<{ id: string }>(
      sql`select id from quiz_attempts where quiz_id = ${quizId} and student_user_id = ${userId} and status = 'in_progress'`,
    );
    return r.rows[0]?.id ?? null;
  }

  /** The attempt as the student may see it right now: to take, waiting for the teacher, or reviewed. */
  attempt(a: Actor, attemptId: string) {
    return this.tenant(a, async (tx) => {
      const own = await this.ownAttempt(tx, a, attemptId);
      await finalizeExpired(tx, { attemptId });
      const [t] = (
        await tx.execute<{
          id: string;
          status: string;
          attempt_no: number;
          seed: number;
          started_at: string;
          due_at: string | null;
          submitted_at: string | null;
          submit_reason: string | null;
          score: number | null;
          feedback: string | null;
          server_now: string;
        }>(sql`
          select id, status, attempt_no, seed, ${iso('started_at')} as started_at, ${iso('due_at')} as due_at, ${iso('submitted_at')} as submitted_at, submit_reason,
                 score::float8 as score, feedback, ${iso('now()')} as server_now
          from quiz_attempts where id = ${attemptId}`)
      ).rows;
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      const q = await this.visibleQuiz(tx, a, own.quiz_id);
      const header = {
        quiz: {
          id: q.id,
          title: q.title,
          course: q.course,
          instructions: q.instructions,
          durationMinutes: q.duration_minutes,
        },
        attempt: {
          id: t.id,
          attemptNo: t.attempt_no,
          status: t.status,
          startedAt: t.started_at,
          dueAt: t.due_at,
          submittedAt: t.submitted_at,
          submitReason: t.submit_reason,
        },
        serverNow: t.server_now,
      };

      if (t.status !== 'in_progress' && !q.published) {
        // Submitted: the student sees that it arrived, never a score or marking before publish.
        return { mode: 'waiting' as const, ...header };
      }

      const questions = (
        await tx.execute<QRow>(
          sql`select id, parent_id, position, type, prompt, body, points, explanation, media_file_id from quiz_questions where quiz_id = ${own.quiz_id} order by position`,
        )
      ).rows;
      const ordered = this.order(questions, q.shuffle_questions, t.seed);
      const answers = new Map(
        (
          await tx.execute<{
            question_id: string;
            answer: unknown;
            points: number | null;
            feedback: string | null;
          }>(
            sql`select question_id, answer, points::float8 as points, feedback from quiz_answers where attempt_id = ${attemptId}`,
          )
        ).rows.map((r) => [r.question_id, r]),
      );
      const kinds = await mediaKinds(
        tx,
        questions.map((x) => x.media_file_id),
      );
      const media = (x: QRow) =>
        x.media_file_id ? { id: x.media_file_id, kind: kinds.get(x.media_file_id) ?? null } : null;
      const seedOf = (x: QRow) => t.seed + x.position * 7919;
      const view = (x: QRow) =>
        viewFor(x.type, x.body, { shuffle: q.shuffle_options, seed: seedOf(x) });
      // Saved answers are stored with authoring ids; the student only ever sees view tokens.
      const given = (x: QRow) => {
        const r = answers.get(x.id)?.answer;
        return r == null ? null : answerToView(x.type, x.body, seedOf(x), r);
      };

      if (t.status === 'in_progress') {
        return {
          mode: 'take' as const,
          ...header,
          questions: ordered.map((x) => ({
            id: x.id,
            parentId: x.parent_id,
            type: x.type,
            prompt: x.prompt,
            points: x.points,
            media: media(x),
            view: view(x),
          })),
          answers: Object.fromEntries(
            ordered.filter((x) => given(x) !== null).map((x) => [x.id, given(x)]),
          ),
        };
      }

      // Published: the review.
      return {
        mode: 'review' as const,
        ...header,
        score: t.score,
        totalMarks: q.total_marks,
        feedback: t.feedback,
        showAnswers: q.show_answers,
        questions: ordered.map((x) => {
          const r = answers.get(x.id);
          return {
            id: x.id,
            parentId: x.parent_id,
            type: x.type,
            prompt: x.prompt,
            points: x.points,
            media: media(x),
            view: view(x),
            answer: given(x),
            awarded: isScorable(x.type) ? (r?.points ?? 0) : null,
            feedback: r?.feedback ?? null,
            // Solutions only when the teacher chose to show them.
            ...(q.show_answers ? { solution: x.body, explanation: x.explanation } : {}),
          };
        }),
      };
    });
  }

  /** Whole units (a passage with its questions, or a single question) in a stable order. */
  private order(qs: QRow[], shuffle: boolean, seed: number): QRow[] {
    const kids = new Map<string, QRow[]>();
    for (const q of qs)
      if (q.parent_id) kids.set(q.parent_id, [...(kids.get(q.parent_id) ?? []), q]);
    const tops = qs.filter((q) => !q.parent_id);
    return (shuffle ? shuffled(tops, seed) : tops).flatMap((t) => [t, ...(kids.get(t.id) ?? [])]);
  }

  /** My attempt row, locked while I change it. Someone else's attempt is simply "not found". */
  private async ownAttempt(tx: Tx, a: Actor, attemptId: string, lock = false) {
    const [t] = (
      await tx.execute<{
        id: string;
        quiz_id: string;
        campus_id: string;
        status: string;
        seed: number;
        expired: boolean;
      }>(sql`
        select t.id, t.quiz_id, t.campus_id, t.status, t.seed,
               (q.status = 'closed' or (t.due_at is not null and now() > t.due_at + ${sql.raw(`interval '${GRACE_SECONDS} seconds'`)})) as expired
        from quiz_attempts t join quizzes q on q.id = t.quiz_id
        where t.id = ${attemptId} and t.student_user_id = ${a.userId}
        ${lock ? sql`for update of t` : sql``}`)
    ).rows;
    if (!t) throw new AppError('RESOURCE_NOT_FOUND');
    return t;
  }

  /** Autosave. Answers are checked against their question's type; `null` clears an answer. */
  async saveAnswers(a: Actor, attemptId: string, answers: Record<string, unknown>) {
    const closed = await this.tenant(a, async (tx) => {
      const t = await this.ownAttempt(tx, a, attemptId, true);
      if (t.status !== 'in_progress') return true;
      if (t.expired) {
        // Time is up: keep what was saved, mark it, and tell the student after this commits.
        await submitAttempt(tx, attemptId, 'timeout');
        return true;
      }
      const qs = new Map(
        (
          await tx.execute<{ id: string; type: QuestionType; body: unknown; position: number }>(
            sql`select id, type, body, position from quiz_questions where quiz_id = ${t.quiz_id}`,
          )
        ).rows.map((r) => [r.id, r]),
      );
      const problems: { path: string; message: string }[] = [];
      const clean = new Map<string, unknown>();
      for (const [qid, value] of Object.entries(answers)) {
        const x = qs.get(qid);
        if (!x || !isScorable(x.type)) {
          problems.push({ path: `answers.${qid}`, message: 'not a question of this quiz' });
        } else if (value !== null) {
          try {
            const seed = t.seed + x.position * 7919; // as in the take view
            clean.set(qid, answerFromView(x.type, x.body, seed, parseAnswer(x.type, value)));
          } catch (e) {
            problems.push({
              path: `answers.${qid}`,
              message:
                e instanceof ZodError ? e.issues.map((i) => i.message).join('; ') : 'invalid',
            });
          }
        } else {
          clean.set(qid, null);
        }
      }
      if (problems.length) throw new AppError('VALIDATION_FAILED', problems);

      for (const [qid, value] of clean) {
        if (value === null) {
          await tx.execute(
            sql`delete from quiz_answers where attempt_id = ${attemptId} and question_id = ${qid}`,
          );
        } else {
          await tx.execute(sql`
            insert into quiz_answers (institution_id, campus_id, attempt_id, question_id, answer)
            values (${a.institutionId}, ${t.campus_id}, ${attemptId}, ${qid}, ${JSON.stringify(value)}::jsonb)
            on conflict (attempt_id, question_id) do update set answer = excluded.answer, saved_at = now()`);
        }
      }
      return false;
    });
    if (closed) throw new AppError('QUIZ_ATTEMPT_CLOSED');
    return { saved: Object.keys(answers).length };
  }

  /** Submitting twice is harmless: the second call just reports the state. */
  submit(a: Actor, attemptId: string) {
    return this.tenant(a, async (tx) => {
      const t = await this.ownAttempt(tx, a, attemptId, true);
      if (t.status === 'in_progress') {
        await submitAttempt(tx, attemptId, t.expired ? 'timeout' : 'student');
      }
      const [r] = (
        await tx.execute<{
          status: string;
          submitted_at: string | null;
          submit_reason: string | null;
        }>(
          sql`select status, ${iso('submitted_at')} as submitted_at, submit_reason from quiz_attempts where id = ${attemptId}`,
        )
      ).rows;
      return {
        status: r?.status,
        submittedAt: r?.submitted_at ?? null,
        submitReason: r?.submit_reason ?? null,
      };
    });
  }
}
