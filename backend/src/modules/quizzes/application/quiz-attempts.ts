import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { onQuizSubmitted } from '../../learning/application/events.js';
import {
  isBlank,
  isManual,
  isScorable,
  markFraction,
  pointsFor,
  type QuestionType,
} from './question-types.js';

/** Time allowed on top of the due time for the network and clock differences of a last save. */
export const GRACE_SECONDS = 5;

/** A timestamp column as ISO 8601 text (`2026-11-18T22:10:52.015+05:00`), which every browser parses. */
export const iso = (col: string) => sql.raw(`(to_json(${col})#>>'{}')`);

export type SubmitReason = 'student' | 'timeout';

/**
 * Marks and closes one attempt. Safe to call twice (and concurrently): the row is locked, and an
 * attempt that is no longer in progress is left exactly as it is.
 *
 * Every scorable question ends up with an answer row. Unanswered questions score 0; long answers
 * that were written stay unmarked (points null) until the teacher marks them.
 */
export async function submitAttempt(
  tx: Tx,
  attemptId: string,
  reason: SubmitReason,
): Promise<void> {
  const [att] = (
    await tx.execute<{ id: string; quiz_id: string; campus_id: string; status: string }>(
      sql`select id, quiz_id, campus_id, status from quiz_attempts where id = ${attemptId} for update`,
    )
  ).rows;
  if (att?.status !== 'in_progress') return;

  const questions = (
    await tx.execute<{ id: string; type: QuestionType; body: unknown; points: number }>(
      sql`select id, type, body, points from quiz_questions where quiz_id = ${att.quiz_id} order by position`,
    )
  ).rows.filter((q) => isScorable(q.type));
  const saved = new Map(
    (
      await tx.execute<{ question_id: string; answer: unknown }>(
        sql`select question_id, answer from quiz_answers where attempt_id = ${attemptId}`,
      )
    ).rows.map((r) => [r.question_id, r.answer]),
  );

  let pending = 0;
  const rows = questions.map((q) => {
    const answer = saved.has(q.id) ? saved.get(q.id) : null;
    const needsTeacher = isManual(q.type) && !isBlank(q.type, answer);
    if (needsTeacher) pending++;
    const points = needsTeacher ? null : pointsFor(q.points, markFraction(q.type, q.body, answer));
    return { id: q.id, answer, points, auto: !needsTeacher };
  });

  if (rows.length) {
    await tx.execute(sql`
      insert into quiz_answers (institution_id, campus_id, attempt_id, question_id, answer, points, auto_marked)
      select a.institution_id, a.campus_id, a.id, v.qid::uuid, v.answer::jsonb, v.points::numeric, v.auto::boolean
      from quiz_attempts a,
        (values ${sql.join(
          rows.map(
            (r) => sql`(${r.id}, ${JSON.stringify(r.answer ?? null)}, ${r.points}, ${r.auto})`,
          ),
          sql`, `,
        )}) as v(qid, answer, points, auto)
      where a.id = ${attemptId}
      on conflict (attempt_id, question_id)
      do update set points = excluded.points, auto_marked = excluded.auto_marked`);
  }

  const total = rows.reduce((n, r) => n + (r.points ?? 0), 0);
  await tx.execute(sql`
    update quiz_attempts set
      status = ${pending === 0 ? 'graded' : 'submitted'},
      submitted_at = now(),
      submit_reason = ${reason},
      score = ${Math.round(total * 100) / 100},
      pending_manual = ${pending},
      graded_at = ${pending === 0 ? sql`now()` : sql`null`}
    where id = ${attemptId}`);
  await onQuizSubmitted(tx, attemptId);
}

/**
 * Closes attempts whose time has run out, or whose quiz was closed, with whatever was saved.
 * Called whenever someone reads attempts, so abandoned or interrupted tries never stay open and
 * no background job is needed.
 */
export async function finalizeExpired(
  tx: Tx,
  f: { quizId?: string; studentUserId?: string; attemptId?: string },
): Promise<number> {
  const due = (
    await tx.execute<{ id: string }>(sql`
      select a.id from quiz_attempts a join quizzes q on q.id = a.quiz_id
      where a.status = 'in_progress'
        and (q.status = 'closed'
             or (a.due_at is not null and a.due_at + ${sql.raw(`interval '${GRACE_SECONDS} seconds'`)} < now()))
        ${f.quizId ? sql`and a.quiz_id = ${f.quizId}` : sql``}
        ${f.studentUserId ? sql`and a.student_user_id = ${f.studentUserId}` : sql``}
        ${f.attemptId ? sql`and a.id = ${f.attemptId}` : sql``}`)
  ).rows;
  for (const r of due) await submitAttempt(tx, r.id, 'timeout');
  return due.length;
}

/** SQL ordering that picks the attempt that counts, per the quiz's scoring policy. */
export const countedOrder = (scoring: string) =>
  sql.raw(
    scoring === 'latest'
      ? 'attempt_no desc'
      : scoring === 'first'
        ? 'attempt_no asc'
        : 'score desc nulls last, attempt_no asc',
  );

/** The attempt that counts for each student (only fully marked attempts can count). */
export async function countedAttempts(tx: Tx, quizId: string, scoring: string) {
  const r = await tx.execute<{ student_user_id: string; id: string; score: number }>(sql`
    select distinct on (student_user_id) student_user_id, id, score::float8 as score
    from quiz_attempts where quiz_id = ${quizId} and status = 'graded'
    order by student_user_id, ${countedOrder(scoring)}`);
  return new Map(r.rows.map((x) => [x.student_user_id, { attemptId: x.id, score: x.score }]));
}
