import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { notifyUsers } from '../../communications/application/notify.js';
import type { Scope } from '../../courses/application/courses.service.js';
import { mediaKinds } from '../../files/application/files.service.js';
import {
  answerFromView,
  markFraction,
  parseAnswer,
  type QuestionType,
  shuffled,
  viewFor,
} from '../../quizzes/application/question-types.js';
import {
  award,
  ensureBadges,
  evaluateBadges,
  metrics,
  recordSkill,
  scheduleReview,
  touchActivity,
  type Who,
} from './events.js';
import { DAILY_GOAL, POINTS, round1, skillStatus, trophyFor, WEEK_DAYS } from './rules.js';

/** A number from text, so a question's shuffle is the same all day for one student. */
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

export type Profile = Awaited<ReturnType<LearningService['profile']>>;

@Injectable()
export class LearningService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  private async whoIs(tx: Tx, a: Actor): Promise<Who> {
    const [s] = (
      await tx.execute<{ campus_id: string }>(
        sql`select campus_id from students where user_id = ${a.userId}`,
      )
    ).rows;
    if (!s) throw new AppError('RESOURCE_NOT_FOUND');
    return { institutionId: a.institutionId, campusId: s.campus_id, studentUserId: a.userId };
  }

  // ── Profile ────────────────────────────────────────────────────────────

  /** Everything about how one student is learning, computed from real records. */
  async profile(tx: Tx, studentId: string) {
    const today = await todayFor(tx);
    const [st] = (
      await tx.execute<{ name: string; campus_id: string }>(
        sql`select u.display_name as name, s.campus_id from students s join users u on u.id = s.user_id where s.user_id = ${studentId}`,
      )
    ).rows;
    if (!st) throw new AppError('RESOURCE_NOT_FOUND');
    const m = await metrics(tx, studentId);
    const [pts] = (
      await tx.execute<{ week: number; goal_events: number }>(sql`
        select (select coalesce(sum(points), 0)::int from point_events where student_user_id = ${studentId} and created_at >= now() - ${sql.raw(`interval '${WEEK_DAYS} days'`)}) as week,
               (select coalesce(sum(events), 0)::int from student_activity where student_user_id = ${studentId} and day = ${today}::date) as goal_events`)
    ).rows;
    const earned = (
      await tx.execute<{ name: string; description: string; at: string }>(
        sql`select b.name, b.description, (to_json(s.awarded_at)#>>'{}') as at from student_badges s join badges b on b.id = s.badge_id where s.student_user_id = ${studentId} order by s.awarded_at desc`,
      )
    ).rows;
    const next = (
      await tx.execute<{
        name: string;
        description: string;
        metric: keyof typeof m;
        threshold: number;
      }>(sql`
        select b.name, b.description, b.metric, b.threshold from badges b
        where b.active and b.campus_id = ${st.campus_id} and not exists (select 1 from student_badges s where s.badge_id = b.id and s.student_user_id = ${studentId})
        order by b.threshold limit 12`)
    ).rows;
    const trophies = { platinum: 0, gold: 0, silver: 0, bronze: 0 };
    const results = (
      await tx.execute<{ percent: number }>(sql`
        select (r.marks::float8 / a.total_marks * 100) as percent from results r join assessments a on a.id = r.assessment_id
        join quizzes z on z.assessment_id = a.id where a.published and r.marks is not null and r.student_user_id = ${studentId}`)
    ).rows;
    for (const r of results) {
      const t = trophyFor(r.percent);
      if (t) trophies[t]++;
    }
    const skills = (
      await tx.execute<{ skill: string; answered: number; skipped: number; correct: number }>(sql`
        select skill, sum(answered)::int as answered, sum(skipped)::int as skipped, sum(correct)::float8 as correct
        from skill_stats where student_user_id = ${studentId} group by skill order by skill`)
    ).rows.map((s) => {
      const accuracy = s.answered ? s.correct / s.answered : 0;
      return {
        skill: s.skill,
        answered: s.answered,
        skipped: s.skipped,
        accuracy: round1(accuracy * 100),
        status: skillStatus(s.answered, accuracy),
      };
    });
    const weak = skills.filter((s) => s.status === 'weak').map((s) => s.skill);
    const courses = (
      await tx.execute<{ id: string; name: string; total: number; done: number }>(sql`
        select c.id, c.name,
          count(n.id) filter (where n.kind = 'lesson' and content_node_visible(n.id))::int as total,
          count(p.node_id) filter (where n.kind = 'lesson' and p.completed_at is not null and content_node_visible(n.id))::int as done
        from enrollments e join courses c on c.id = e.course_id
        left join content_nodes n on n.course_id = c.id
        left join lesson_progress p on p.node_id = n.id and p.student_user_id = e.student_user_id
        where e.student_user_id = ${studentId} group by c.id, c.name order by c.name`)
    ).rows;
    const recommended = (
      await tx.execute<{ id: string; title: string; course: string; skill: string | null }>(sql`
        select n.id, n.title, c.name as course, n.skill from content_nodes n join courses c on c.id = n.course_id
        where n.kind = 'lesson' and content_node_visible(n.id)
          and exists (select 1 from enrollments e where e.course_id = n.course_id and e.student_user_id = ${studentId})
          and not exists (select 1 from lesson_progress p where p.node_id = n.id and p.student_user_id = ${studentId} and p.completed_at is not null)
        order by (n.skill in (${inList(weak)})) desc nulls last, n.position limit 5`)
    ).rows;
    const [rev] = (
      await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from review_items ri join quiz_questions q on q.id = ri.question_id
        join quizzes z on z.id = q.quiz_id join assessments a on a.id = z.assessment_id
        where ri.student_user_id = ${studentId} and ri.due_on <= ${today}::date and a.published`)
    ).rows;
    return {
      student: { id: studentId, name: st.name },
      points: { total: m.points_total, thisWeek: pts?.week ?? 0 },
      streak: { days: m.streak_days },
      today: { done: pts?.goal_events ?? 0, goal: DAILY_GOAL },
      badges: {
        earned: earned.map((b) => ({ name: b.name, description: b.description, awardedAt: b.at })),
        next: next.map((b) => ({
          name: b.name,
          description: b.description,
          current: Math.min(m[b.metric], b.threshold),
          threshold: b.threshold,
        })),
      },
      trophies,
      skills,
      courses: courses.map((c) => ({
        ...c,
        percent: c.total ? round1((c.done / c.total) * 100) : 0,
      })),
      recommended,
      revisionsDue: rev?.n ?? 0,
    };
  }

  /** The student, a guardian, staff who may see people, or a teacher of one of their courses. */
  private async assertCanView(
    tx: Tx,
    a: Actor,
    f: { people: boolean; teaches: boolean; all: boolean },
    studentId: string,
  ) {
    const exists = await tx.execute(sql`select 1 from students where user_id = ${studentId}`);
    if (!exists.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
    if (a.userId === studentId || f.people) return;
    const link = await tx.execute(
      sql`select 1 from guardian_links where guardian_user_id = ${a.userId} and student_user_id = ${studentId}`,
    );
    if (link.rows.length) return;
    if (f.teaches) {
      const t = await tx.execute(sql`
        select 1 from enrollments e join courses c on c.id = e.course_id
        where e.student_user_id = ${studentId} ${f.all ? sql`` : sql`and c.teacher_user_id = ${a.userId}`} limit 1`);
      if (t.rows.length) return;
    }
    throw new AppError('RESOURCE_NOT_FOUND');
  }

  profileOf(a: Actor, f: { people: boolean; teaches: boolean; all: boolean }, studentId: string) {
    return this.tenant(a, async (tx) => {
      await this.assertCanView(tx, a, f, studentId);
      return this.profile(tx, studentId);
    });
  }

  // ── Revision ───────────────────────────────────────────────────────────

  /** Questions due for revision, from quizzes whose results are published, in a stable order for the day. */
  due(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const rows = (
        await tx.execute<{
          id: string;
          type: QuestionType;
          prompt: string;
          body: unknown;
          points: number;
          media_file_id: string | null;
          quiz: string;
        }>(sql`
          select q.id, q.type, q.prompt, q.body, q.points, q.media_file_id, s.title as quiz
          from review_items ri join quiz_questions q on q.id = ri.question_id
          join quizzes z on z.id = q.quiz_id join assessments s on s.id = z.assessment_id
          where ri.student_user_id = ${a.userId} and ri.due_on <= ${today}::date and s.published
          order by ri.due_on, q.id limit 10`)
      ).rows;
      const kinds = await mediaKinds(
        tx,
        rows.map((r) => r.media_file_id),
      );
      return rows.map((r) => ({
        questionId: r.id,
        quiz: r.quiz,
        type: r.type,
        prompt: r.prompt,
        points: r.points,
        media: r.media_file_id
          ? { id: r.media_file_id, kind: kinds.get(r.media_file_id) ?? null }
          : null,
        view: viewFor(r.type, r.body, { shuffle: true, seed: hash(`${r.id}${today}`) }),
      }));
    });
  }

  /**
   * Marks a revision answer on the server, reschedules the question (SM-2), updates the skill
   * record, and gives revision points at most once per question per day.
   */
  answer(a: Actor, questionId: string, answer: unknown) {
    return this.tenant(a, async (tx) => {
      const who = await this.whoIs(tx, a);
      const [q] = (
        await tx.execute<{
          type: QuestionType;
          body: unknown;
          explanation: string | null;
          skill: string | null;
          course_id: string;
          points: number;
        }>(sql`
          select q.type, q.body, q.explanation, q.skill, s.course_id, q.points
          from review_items ri join quiz_questions q on q.id = ri.question_id
          join quizzes z on z.id = q.quiz_id join assessments s on s.id = z.assessment_id
          where ri.student_user_id = ${a.userId} and ri.question_id = ${questionId} and s.published`)
      ).rows;
      if (!q) throw new AppError('RESOURCE_NOT_FOUND');
      let clean: unknown;
      try {
        clean = parseAnswer(q.type, answer);
      } catch {
        throw new AppError('VALIDATION_FAILED', [
          { path: 'answer', message: 'not a valid answer to this question' },
        ]);
      }
      const today = await todayFor(tx);
      // The revision view gave tokens for today's shuffle (see due()); map them back before marking.
      // ponytail: an answer sent after midnight to yesterday's view marks against the wrong shuffle.
      clean = answerFromView(q.type, q.body, hash(`${questionId}${today}`), clean);
      const fraction = markFraction(q.type, q.body, clean);
      const next = await scheduleReview(tx, who, questionId, fraction);
      if (q.skill) await recordSkill(tx, who, q.skill, q.course_id, fraction);
      const given = await award(tx, who, {
        kind: 'revision',
        ref: `${questionId}:${today}`,
        points: POINTS.revisionAnswered,
        courseId: q.course_id,
      });
      if (given) await touchActivity(tx, who);
      const badges = given ? await evaluateBadges(tx, who) : [];
      return {
        fraction,
        correct: fraction >= 1,
        points: given ? POINTS.revisionAnswered : 0,
        badges,
        nextDue: next.dueOn,
        solution: q.body,
        explanation: q.explanation,
      };
    });
  }

  // ── Leaderboards ───────────────────────────────────────────────────────

  /**
   * Top learners by points. A student sees only the boards of their own class, courses and
   * campus; staff see boards in their campus. Names are the school's own display names.
   */
  leaderboard(
    a: Actor,
    who: { staff: boolean },
    scope: 'campus' | 'class' | 'course' | 'lesson' | 'assessment',
    id: string | undefined,
    period: 'week' | 'all',
  ) {
    return this.tenant(a, async (tx) => {
      let filter = sql`true`;
      if (scope !== 'campus') {
        if (!id)
          throw new AppError('VALIDATION_FAILED', [{ path: 'id', message: 'choose which one' }]);
        const course =
          scope === 'course'
            ? id
            : scope === 'lesson'
              ? (
                  await tx.execute<{ c: string }>(
                    sql`select course_id as c from content_nodes where id = ${id}`,
                  )
                ).rows[0]?.c
              : scope === 'assessment'
                ? (
                    await tx.execute<{ c: string }>(
                      sql`select course_id as c from assessments where id = ${id}`,
                    )
                  ).rows[0]?.c
                : null;
        if (scope === 'class') {
          const ok =
            (await tx.execute(sql`select 1 from classes where id = ${id}`)).rows.length > 0;
          const mine =
            who.staff ||
            (
              await tx.execute(
                sql`select 1 from class_enrolments where class_id = ${id} and student_user_id = ${a.userId}`,
              )
            ).rows.length > 0;
          if (!ok || !mine) throw new AppError('RESOURCE_NOT_FOUND');
          filter = sql`p.student_user_id in (select student_user_id from class_enrolments where class_id = ${id} and status = 'enrolled')`;
        } else {
          if (!course) throw new AppError('RESOURCE_NOT_FOUND');
          const visible =
            who.staff ||
            (
              await tx.execute(
                sql`select 1 from enrollments where course_id = ${course} and student_user_id = ${a.userId}`,
              )
            ).rows.length > 0;
          if (!visible) throw new AppError('RESOURCE_NOT_FOUND');
          filter =
            scope === 'course'
              ? sql`p.course_id = ${id}`
              : scope === 'lesson'
                ? sql`p.node_id = ${id}`
                : sql`p.assessment_id = ${id}`;
        }
      }
      const rows = (
        await tx.execute<{ id: string; name: string; points: number; rank: number }>(sql`
          select * from (
            select p.student_user_id as id, u.display_name as name, sum(p.points)::int as points,
                   dense_rank() over (order by sum(p.points) desc)::int as rank
            from point_events p join users u on u.id = p.student_user_id
            where ${filter} ${period === 'week' ? sql`and p.created_at >= now() - ${sql.raw(`interval '${WEEK_DAYS} days'`)}` : sql``}
            group by p.student_user_id, u.display_name) t
          order by points desc, name limit 50`)
      ).rows;
      return {
        scope,
        period,
        top: rows.slice(0, 20).map((r) => ({
          userId: r.id,
          name: r.name,
          points: r.points,
          rank: r.rank,
          you: r.id === a.userId,
        })),
        you: rows.find((r) => r.id === a.userId) ?? null,
      };
    });
  }

  // ── Awards and badge administration ────────────────────────────────────

  /** A teacher gives points with a reason, only to a student they teach (an administrator: any). */
  teacherAward(s: Scope, input: { studentUserId: string; points: number; note: string }) {
    return this.tenant(s, async (tx) => {
      await this.assertCanView(
        tx,
        s,
        { people: false, teaches: true, all: s.all },
        input.studentUserId,
      );
      const [st] = (
        await tx.execute<{ campus_id: string }>(
          sql`select campus_id from students where user_id = ${input.studentUserId}`,
        )
      ).rows;
      const who: Who = {
        institutionId: s.institutionId,
        campusId: (st as { campus_id: string }).campus_id,
        studentUserId: input.studentUserId,
      };
      const ref = randomUUID();
      await award(tx, who, {
        kind: 'teacher_award',
        ref,
        points: input.points,
        note: input.note,
        awardedBy: s.userId,
      });
      await notifyUsers(tx, s.institutionId, [input.studentUserId], {
        kind: 'award',
        title: `You earned ${input.points} points`,
        body: input.note,
        link: '/learn',
        campusId: who.campusId,
      });
      const badges = await evaluateBadges(tx, who);
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'learning.points_awarded',
        entityType: 'student',
        entityId: input.studentUserId,
        meta: { points: input.points },
      });
      return { awarded: input.points, badges };
    });
  }

  async badgeCatalog(a: Actor, campusId: string) {
    return this.tenant(a, async (tx) => {
      await ensureBadges(tx, { institutionId: a.institutionId, campusId, studentUserId: a.userId });
      return (
        await tx.execute<{
          id: string;
          code: string;
          name: string;
          description: string;
          metric: string;
          threshold: number;
          active: boolean;
          earned: number;
        }>(sql`
          select b.id, b.code, b.name, b.description, b.metric, b.threshold, b.active,
                 (select count(*)::int from student_badges s where s.badge_id = b.id) as earned
          from badges b where b.campus_id = ${campusId} order by b.threshold, b.name`)
      ).rows;
    });
  }

  createBadge(
    a: Actor,
    campusId: string,
    input: { code: string; name: string; description: string; metric: string; threshold: number },
  ) {
    return this.tenant(a, async (tx) => {
      await ensureBadges(tx, { institutionId: a.institutionId, campusId, studentUserId: a.userId });
      const r = await tx.execute<{ id: string }>(sql`
        insert into badges (institution_id, campus_id, code, name, description, metric, threshold)
        values (${a.institutionId}, ${campusId}, ${input.code}, ${input.name}, ${input.description}, ${input.metric}, ${input.threshold})
        on conflict (campus_id, code) do nothing returning id`);
      if (!r.rows[0]) throw new AppError('RESOURCE_CONFLICT');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'learning.badge_created',
        entityType: 'badge',
        entityId: r.rows[0].id,
      });
      return { id: r.rows[0].id };
    });
  }

  updateBadge(
    a: Actor,
    id: string,
    input: { name?: string; description?: string; threshold?: number; active?: boolean },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        update badges set name = ${input.name ?? sql`name`}, description = ${input.description ?? sql`description`},
          threshold = ${input.threshold ?? sql`threshold`}, active = ${input.active ?? sql`active`} where id = ${id} returning id`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'learning.badge_updated',
        entityType: 'badge',
        entityId: id,
      });
    });
  }
}
