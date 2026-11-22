import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { onQuizPublished } from '../../learning/application/events.js';
import { countedOrder, finalizeExpired } from './quiz-attempts.js';

/**
 * Runs inside the existing "publish results" step for a quiz assessment, before it is marked
 * published. Nothing reaches the results table (and so no student or guardian) until the teacher
 * publishes, and publishing is refused while any answer still waits for the teacher.
 *
 * For assessments without a quiz it does nothing.
 */
export async function prepareQuizPublish(tx: Tx, assessmentId: string): Promise<void> {
  const [q] = (
    await tx.execute<{ id: string; scoring: string }>(
      sql`select id, scoring from quizzes where assessment_id = ${assessmentId} for update`,
    )
  ).rows;
  if (!q) return;

  // Attempts whose time is up are closed first; only tries with time still left can block.
  await finalizeExpired(tx, { quizId: q.id });
  const [n] = (
    await tx.execute<{ open: number; pending: number }>(sql`
      select count(*) filter (where status = 'in_progress')::int as open,
             count(*) filter (where status = 'submitted')::int as pending
      from quiz_attempts where quiz_id = ${q.id}`)
  ).rows;
  if (n?.open) throw new AppError('QUIZ_ATTEMPTS_OPEN', { attempts: n.open });
  if (n?.pending) throw new AppError('QUIZ_PENDING_REVIEW', { attempts: n.pending });

  // One mark per student, from the attempt the scoring policy picks. A student who left the
  // course since attempting has no enrolment to attach a result to, so is skipped.
  await tx.execute(sql`
    insert into results (institution_id, campus_id, assessment_id, course_id, student_user_id, marks)
    select a.institution_id, a.campus_id, a.id, a.course_id, c.student_user_id, c.score
    from assessments a
    join (
      select distinct on (student_user_id) student_user_id, score
      from quiz_attempts where quiz_id = ${q.id} and status = 'graded'
      order by student_user_id, ${countedOrder(q.scoring)}
    ) c on true
    join enrollments e on e.course_id = a.course_id and e.student_user_id = c.student_user_id
    where a.id = ${assessmentId}
    on conflict (assessment_id, student_user_id)
    do update set marks = excluded.marks, updated_at = now()`);

  await tx.execute(
    sql`update quizzes set status = 'closed', updated_at = now() where id = ${q.id}`,
  );
  await onQuizPublished(tx, assessmentId);
}
