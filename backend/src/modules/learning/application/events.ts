import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { isBlank, type QuestionType } from '../../quizzes/application/question-types.js';
import { BADGE_METRICS, DEFAULT_BADGES, POINTS, quizScorePoints, streakFrom } from './rules.js';
import { NEW_ITEM, qualityOf, sm2 } from './spaced.js';

/** Whose learning an event belongs to. Always taken from stored rows or the session, never the browser. */
export interface Who {
  institutionId: string;
  campusId: string;
  studentUserId: string;
}

/** Gives points once per (student, kind, ref). Returns whether this call was the one that gave them. */
export async function award(
  tx: Tx,
  who: Who,
  e: {
    kind: string;
    ref: string;
    points: number;
    courseId?: string | null;
    nodeId?: string | null;
    assessmentId?: string | null;
    note?: string | null;
    awardedBy?: string | null;
  },
): Promise<boolean> {
  const r = await tx.execute(sql`
    insert into point_events (institution_id, campus_id, student_user_id, kind, ref, points, course_id, node_id, assessment_id, note, awarded_by)
    values (${who.institutionId}, ${who.campusId}, ${who.studentUserId}, ${e.kind}, ${e.ref}, ${e.points}, ${e.courseId ?? null}, ${e.nodeId ?? null}, ${e.assessmentId ?? null}, ${e.note ?? null}, ${e.awardedBy ?? null})
    on conflict (student_user_id, kind, ref) do nothing returning id`);
  return r.rows.length > 0;
}

/** Records that the student learned something today (the school's date). */
export async function touchActivity(tx: Tx, who: Who): Promise<void> {
  const today = await todayFor(tx);
  await tx.execute(sql`
    insert into student_activity (institution_id, campus_id, student_user_id, day, events)
    values (${who.institutionId}, ${who.campusId}, ${who.studentUserId}, ${today}::date, 1)
    on conflict (student_user_id, day) do update set events = student_activity.events + 1`);
}

export async function currentStreak(tx: Tx, studentUserId: string): Promise<number> {
  const today = await todayFor(tx);
  const days = (
    await tx.execute<{ d: string }>(
      sql`select day::text as d from student_activity where student_user_id = ${studentUserId} order by day desc limit 400`,
    )
  ).rows.map((r) => r.d);
  return streakFrom(days, today);
}

/** The numbers badges are measured against, from real records. */
export async function metrics(
  tx: Tx,
  studentUserId: string,
): Promise<Record<(typeof BADGE_METRICS)[number], number>> {
  const [m] = (
    await tx.execute<{
      lessons: number;
      quizzes: number;
      perfect: number;
      points: number;
      revisions: number;
    }>(sql`
      select
        (select count(*)::int from lesson_progress where student_user_id = ${studentUserId} and completed_at is not null) as lessons,
        (select count(distinct quiz_id)::int from quiz_attempts where student_user_id = ${studentUserId} and status in ('submitted', 'graded')) as quizzes,
        (select count(*)::int from quiz_attempts t join quizzes z on z.id = t.quiz_id join assessments a on a.id = z.assessment_id
          where t.student_user_id = ${studentUserId} and t.status = 'graded' and t.score >= a.total_marks) as perfect,
        (select coalesce(sum(points), 0)::int from point_events where student_user_id = ${studentUserId}) as points,
        (select count(*)::int from point_events where student_user_id = ${studentUserId} and kind = 'revision') as revisions`)
  ).rows;
  return {
    lessons_completed: m?.lessons ?? 0,
    quizzes_completed: m?.quizzes ?? 0,
    perfect_quizzes: m?.perfect ?? 0,
    points_total: m?.points ?? 0,
    revisions_done: m?.revisions ?? 0,
    streak_days: await currentStreak(tx, studentUserId),
  };
}

/** Starts a campus with the standard badges the first time it needs them. */
export async function ensureBadges(tx: Tx, who: Who): Promise<void> {
  const have = await tx.execute(
    sql`select 1 from badges where campus_id = ${who.campusId} limit 1`,
  );
  if (have.rows.length) return;
  for (const b of DEFAULT_BADGES) {
    await tx.execute(sql`
      insert into badges (institution_id, campus_id, code, name, description, metric, threshold)
      values (${who.institutionId}, ${who.campusId}, ${b.code}, ${b.name}, ${b.description}, ${b.metric}, ${b.threshold})
      on conflict (campus_id, code) do nothing`);
  }
}

/** Gives every badge the student now qualifies for, once, and tells them. Returns the new badge names. */
export async function evaluateBadges(tx: Tx, who: Who): Promise<string[]> {
  await ensureBadges(tx, who);
  const open = (
    await tx.execute<{
      id: string;
      name: string;
      description: string;
      metric: (typeof BADGE_METRICS)[number];
      threshold: number;
    }>(sql`
      select b.id, b.name, b.description, b.metric, b.threshold from badges b
      where b.active and b.campus_id = ${who.campusId}
        and not exists (select 1 from student_badges s where s.badge_id = b.id and s.student_user_id = ${who.studentUserId})`)
  ).rows;
  if (!open.length) return [];
  const m = await metrics(tx, who.studentUserId);
  const earned: string[] = [];
  for (const b of open.filter((x) => m[x.metric] >= x.threshold)) {
    const r = await tx.execute(sql`
      insert into student_badges (institution_id, campus_id, student_user_id, badge_id)
      values (${who.institutionId}, ${who.campusId}, ${who.studentUserId}, ${b.id}) on conflict do nothing returning badge_id`);
    if (!r.rows.length) continue;
    earned.push(b.name);
    await notifyUsers(tx, who.institutionId, [who.studentUserId], {
      kind: 'badge',
      title: `New badge: ${b.name}`,
      body: b.description,
      link: '/learn',
      campusId: who.campusId,
    });
  }
  return earned;
}

/** One answered (or skipped) question's effect on the skill record. */
export async function recordSkill(
  tx: Tx,
  who: Who,
  skill: string,
  courseId: string | null,
  fraction: number | null,
): Promise<void> {
  await tx.execute(sql`
    insert into skill_stats (institution_id, campus_id, student_user_id, course_id, skill, answered, skipped, correct)
    values (${who.institutionId}, ${who.campusId}, ${who.studentUserId}, ${courseId}, ${skill}, ${fraction === null ? 0 : 1}, ${fraction === null ? 1 : 0}, ${fraction ?? 0})
    on conflict (student_user_id, coalesce(course_id, '00000000-0000-0000-0000-000000000000'::uuid), skill) do update set
      answered = skill_stats.answered + excluded.answered, skipped = skill_stats.skipped + excluded.skipped,
      correct = skill_stats.correct + excluded.correct, updated_at = now()`);
}

/** Moves a question along its spaced-repetition schedule after an answer. */
export async function scheduleReview(
  tx: Tx,
  who: Who,
  questionId: string,
  fraction: number,
): Promise<{ dueOn: string; intervalDays: number }> {
  const today = await todayFor(tx);
  const [cur] = (
    await tx.execute<{ ease: number; interval_days: number; reps: number; lapses: number }>(
      sql`select ease::float8 as ease, interval_days, reps, lapses from review_items where student_user_id = ${who.studentUserId} and question_id = ${questionId}`,
    )
  ).rows;
  const prev = cur
    ? { ease: cur.ease, intervalDays: cur.interval_days, reps: cur.reps, lapses: cur.lapses }
    : NEW_ITEM;
  const next = sm2(prev, qualityOf(fraction), today);
  await tx.execute(sql`
    insert into review_items (institution_id, campus_id, student_user_id, question_id, ease, interval_days, reps, lapses, due_on, last_reviewed_on)
    values (${who.institutionId}, ${who.campusId}, ${who.studentUserId}, ${questionId}, ${next.ease}, ${next.intervalDays}, ${next.reps}, ${next.lapses}, ${next.dueOn}::date, ${today}::date)
    on conflict (student_user_id, question_id) do update set ease = excluded.ease, interval_days = excluded.interval_days,
      reps = excluded.reps, lapses = excluded.lapses, due_on = excluded.due_on, last_reviewed_on = excluded.last_reviewed_on`);
  return { dueOn: next.dueOn, intervalDays: next.intervalDays };
}

/**
 * Runs inside the transaction that submits a quiz attempt: points, today's activity, skill
 * records and revision schedule for every automatically marked answer, then any new badges.
 * Questions still waiting for the teacher are left out until they are marked.
 */
export async function onQuizSubmitted(tx: Tx, attemptId: string): Promise<void> {
  const [t] = (
    await tx.execute<{
      institution_id: string;
      campus_id: string;
      student_user_id: string;
      course_id: string;
      assessment_id: string;
    }>(sql`
      select t.institution_id, t.campus_id, t.student_user_id, a.course_id, a.id as assessment_id
      from quiz_attempts t join quizzes z on z.id = t.quiz_id join assessments a on a.id = z.assessment_id where t.id = ${attemptId}`)
  ).rows;
  if (!t) return;
  const who: Who = {
    institutionId: t.institution_id,
    campusId: t.campus_id,
    studentUserId: t.student_user_id,
  };
  await award(tx, who, {
    kind: 'quiz_submitted',
    ref: attemptId,
    points: POINTS.quizSubmitted,
    courseId: t.course_id,
    assessmentId: t.assessment_id,
  });
  await touchActivity(tx, who);
  const answers = (
    await tx.execute<{
      question_id: string;
      type: QuestionType;
      skill: string | null;
      answer: unknown;
      points: number | null;
      max: number;
      auto: boolean;
    }>(sql`
      select a.question_id, q.type, q.skill, a.answer, a.points::float8 as points, q.points as max, a.auto_marked as auto
      from quiz_answers a join quiz_questions q on q.id = a.question_id
      where a.attempt_id = ${attemptId} and a.points is not null and q.type <> 'passage'`)
  ).rows;
  for (const a of answers) {
    const blank = isBlank(a.type, a.answer);
    const fraction = a.max ? (a.points ?? 0) / a.max : 0;
    if (a.skill) await recordSkill(tx, who, a.skill, t.course_id, blank ? null : fraction);
    if (a.auto && !blank) await scheduleReview(tx, who, a.question_id, fraction);
  }
  await evaluateBadges(tx, who);
}

/** Runs when a quiz's results are published: points for the score, and any badge that unlocks. */
export async function onQuizPublished(tx: Tx, assessmentId: string): Promise<void> {
  const rows = (
    await tx.execute<{
      institution_id: string;
      campus_id: string;
      student_user_id: string;
      course_id: string;
      percent: number;
    }>(sql`
      select r.institution_id, r.campus_id, r.student_user_id, a.course_id, (r.marks::float8 / a.total_marks * 100) as percent
      from results r join assessments a on a.id = r.assessment_id where r.assessment_id = ${assessmentId} and r.marks is not null`)
  ).rows;
  for (const r of rows) {
    const who: Who = {
      institutionId: r.institution_id,
      campusId: r.campus_id,
      studentUserId: r.student_user_id,
    };
    await award(tx, who, {
      kind: 'quiz_score',
      ref: assessmentId,
      points: quizScorePoints(r.percent),
      courseId: r.course_id,
      assessmentId,
    });
    await evaluateBadges(tx, who);
  }
}
