import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { assertCourse, type Scope } from '../../courses/application/courses.service.js';
import { LearningService } from './learning.service.js';
import { addDays, round1, streakFrom, WEEK_DAYS } from './rules.js';

/** Academic analytics. Every figure is computed from lessons, attempts, results and activity actually recorded. */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(LearningService) private readonly learning: LearningService,
  ) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** One course: who is active, what is being finished, how quizzes and skills are going. */
  course(s: Scope, courseId: string) {
    return this.tenant(s, async (tx) => {
      const c = await assertCourse(tx, s, courseId);
      const today = await todayFor(tx);
      const since = addDays(today, -(WEEK_DAYS - 1));
      const roster = (
        await tx.execute<{ id: string; name: string }>(sql`
          select e.student_user_id as id, u.display_name as name from enrollments e join users u on u.id = e.student_user_id
          where e.course_id = ${courseId} order by u.display_name`)
      ).rows;
      const ids = roster.map((r) => r.id);

      const days = ids.length
        ? (
            await tx.execute<{ id: string; d: string }>(sql`
              select student_user_id as id, day::text as d from student_activity
              where student_user_id in (${inList(ids)}) and day >= ${addDays(today, -60)}::date`)
          ).rows
        : [];
      const byStudent = new Map<string, string[]>();
      for (const r of days) byStudent.set(r.id, [...(byStudent.get(r.id) ?? []), r.d]);
      const activeIds = new Set(days.filter((r) => r.d >= since).map((r) => r.id));
      const streaks = roster.map((r) => streakFrom(byStudent.get(r.id) ?? [], today));

      const lessons = (
        await tx.execute<{ id: string; title: string; done: number; seconds: number }>(sql`
          select n.id, n.title,
            (select count(*)::int from lesson_progress p where p.node_id = n.id and p.completed_at is not null) as done,
            coalesce((select avg(seconds) from lesson_progress p where p.node_id = n.id and p.seconds > 0), 0)::int as seconds
          from content_nodes n where n.course_id = ${courseId} and n.kind = 'lesson' and n.status = 'published' order by n.position`)
      ).rows;

      const quizzes = (
        await tx.execute<{
          assessment_id: string;
          title: string;
          started: number;
          avg: number | null;
        }>(sql`
          select a.id as assessment_id, a.title,
            (select count(distinct t.student_user_id)::int from quiz_attempts t where t.quiz_id = z.id) as started,
            (select avg(best.pct) from (
               select max(t.score::float8) / nullif(a.total_marks, 0) * 100 as pct from quiz_attempts t
               where t.quiz_id = z.id and t.status = 'graded' group by t.student_user_id) best) as avg
          from quizzes z join assessments a on a.id = z.assessment_id where a.course_id = ${courseId} order by a.created_at desc`)
      ).rows;

      const trend = (
        await tx.execute<{ week: string; accuracy: number }>(sql`
          select to_char(date_trunc('week', t.submitted_at), 'YYYY-MM-DD') as week,
                 (sum(w.points::float8) / nullif(sum(q.points), 0) * 100) as accuracy
          from quiz_answers w join quiz_attempts t on t.id = w.attempt_id
          join quiz_questions q on q.id = w.question_id join quizzes z on z.id = t.quiz_id join assessments a on a.id = z.assessment_id
          where a.course_id = ${courseId} and t.status <> 'in_progress' and w.points is not null
          group by 1 order by 1 desc limit 8`)
      ).rows.reverse();

      const skills = (
        await tx.execute<{
          skill: string;
          students: number;
          answered: number;
          accuracy: number;
          weak: number;
        }>(sql`
          select skill, count(*)::int as students, sum(answered)::int as answered,
                 (sum(correct)::float8 / nullif(sum(answered), 0) * 100) as accuracy,
                 count(*) filter (where answered >= 3 and correct::float8 / answered < 0.5)::int as weak
          from skill_stats where course_id = ${courseId} group by skill order by accuracy nulls last`)
      ).rows;
      const needHelp = (
        await tx.execute<{ id: string; name: string; skills: string[] }>(sql`
          select k.student_user_id as id, u.display_name as name, array_agg(k.skill order by k.skill) as skills
          from skill_stats k join users u on u.id = k.student_user_id
          where k.course_id = ${courseId} and k.answered >= 3 and k.correct::float8 / k.answered < 0.5
          group by k.student_user_id, u.display_name order by u.display_name`)
      ).rows;
      const time = ids.length
        ? ((
            await tx.execute<{ secs: number }>(sql`
            select coalesce(sum(p.seconds), 0)::int as secs from lesson_progress p join content_nodes n on n.id = p.node_id
            where n.course_id = ${courseId} and p.student_user_id in (${inList(ids)})`)
          ).rows[0]?.secs ?? 0)
        : 0;
      const board = await this.learning.leaderboard(s, { staff: true }, 'course', courseId, 'all');

      const totalLessons = lessons.length;
      return {
        course: { id: c.id, name: c.name },
        learners: {
          enrolled: roster.length,
          active: activeIds.size,
          inactive: roster
            .filter((r) => !activeIds.has(r.id))
            .map((r) => ({ userId: r.id, name: r.name })),
        },
        engagement: {
          averageStreak: streaks.length
            ? round1(streaks.reduce((n, x) => n + x, 0) / streaks.length)
            : 0,
          onAStreak: streaks.filter((x) => x >= 3).length,
        },
        learningTime: {
          totalMinutes: Math.round(time / 60),
          averageMinutesPerLearner: roster.length ? Math.round(time / 60 / roster.length) : 0,
        },
        lessons: lessons.map((l) => ({
          id: l.id,
          title: l.title,
          completed: l.done,
          incomplete: Math.max(0, roster.length - l.done),
          percent: roster.length ? round1((l.done / roster.length) * 100) : 0,
          averageMinutes: Math.round(l.seconds / 60),
        })),
        completion:
          totalLessons && roster.length
            ? round1(
                (lessons.reduce((n, l) => n + l.done, 0) / (totalLessons * roster.length)) * 100,
              )
            : 0,
        quizzes: quizzes.map((q) => ({
          assessmentId: q.assessment_id,
          title: q.title,
          started: q.started,
          averagePercent: q.avg === null ? null : round1(q.avg),
        })),
        accuracyTrend: trend.map((t) => ({ weekOf: t.week, accuracy: round1(t.accuracy) })),
        skillGaps: skills.map((k) => ({
          skill: k.skill,
          students: k.students,
          answered: k.answered,
          accuracy: k.accuracy === null ? null : round1(k.accuracy),
          weakStudents: k.weak,
        })),
        needHelp: needHelp.map((n) => ({ userId: n.id, name: n.name, skills: n.skills })),
        leaderboard: board.top.slice(0, 5),
      };
    });
  }

  /** Every course the caller may see, side by side: the campus (or organization) academic report. */
  overview(s: Scope) {
    return this.tenant(s, async (tx) => {
      const today = await todayFor(tx);
      const since = addDays(today, -(WEEK_DAYS - 1));
      const rows = (
        await tx.execute<{
          id: string;
          name: string;
          teacher: string | null;
          campus_id: string;
          enrolled: number;
          active: number;
          lessons: number;
          done: number;
          result: number | null;
        }>(sql`
          select c.id, c.name, u.display_name as teacher, c.campus_id,
            (select count(*)::int from enrollments e where e.course_id = c.id) as enrolled,
            (select count(distinct sa.student_user_id)::int from student_activity sa join enrollments e on e.student_user_id = sa.student_user_id and e.course_id = c.id
               where sa.day >= ${since}::date) as active,
            (select count(*)::int from content_nodes n where n.course_id = c.id and n.kind = 'lesson' and n.status = 'published') as lessons,
            (select count(*)::int from lesson_progress p join content_nodes n on n.id = p.node_id
               join enrollments e on e.course_id = n.course_id and e.student_user_id = p.student_user_id
               where n.course_id = c.id and n.kind = 'lesson' and n.status = 'published' and p.completed_at is not null) as done,
            (select avg(r.marks::float8 / a.total_marks * 100) from results r join assessments a on a.id = r.assessment_id
               where a.course_id = c.id and a.published and r.marks is not null) as result
          from courses c left join users u on u.id = c.teacher_user_id
          ${s.all ? sql`` : sql`where c.teacher_user_id = ${s.userId}`} order by c.name`)
      ).rows;
      const courses = rows.map((r) => ({
        id: r.id,
        name: r.name,
        teacher: r.teacher,
        campusId: r.campus_id,
        enrolled: r.enrolled,
        activeThisWeek: r.active,
        lessonCompletion:
          r.lessons && r.enrolled ? round1((r.done / (r.lessons * r.enrolled)) * 100) : 0,
        averageResult: r.result === null ? null : round1(r.result),
      }));
      const enrolled = courses.reduce((n, c) => n + c.enrolled, 0);
      const scored = courses.filter((c) => c.averageResult !== null);
      return {
        totals: {
          courses: courses.length,
          enrollments: enrolled,
          activeThisWeek: courses.reduce((n, c) => n + c.activeThisWeek, 0),
          averageResult: scored.length
            ? round1(scored.reduce((n, c) => n + (c.averageResult ?? 0), 0) / scored.length)
            : null,
        },
        courses,
      };
    });
  }

  /** A guardian's view of each linked child: learning profile, recent published results and teacher feedback. */
  children(a: Actor) {
    return this.tenant(a, async (tx) => {
      const kids = (
        await tx.execute<{ id: string }>(sql`
          select gl.student_user_id as id from guardian_links gl join users u on u.id = gl.student_user_id
          join memberships m on m.institution_id = gl.institution_id and m.user_id = gl.student_user_id and m.status = 'active'
          where gl.guardian_user_id = ${a.userId} order by u.display_name`)
      ).rows;
      return Promise.all(
        kids.map(async ({ id }) => {
          const profile = await this.learning.profile(tx, id);
          const recent = (
            await tx.execute<{
              title: string;
              course: string;
              percent: number;
              feedback: string | null;
            }>(sql`
              select s.title, c.name as course, (r.marks::float8 / s.total_marks * 100) as percent,
                     (select t.feedback from quiz_attempts t join quizzes z on z.id = t.quiz_id
                       where z.assessment_id = s.id and t.student_user_id = r.student_user_id and t.status = 'graded' and t.feedback is not null
                       order by t.attempt_no desc limit 1) as feedback
              from results r join assessments s on s.id = r.assessment_id join courses c on c.id = s.course_id
              where r.student_user_id = ${id} and s.published and r.marks is not null and exists (select 1 from quizzes z where z.assessment_id = s.id)
              order by s.created_at desc limit 5`)
          ).rows;
          return {
            ...profile,
            recentQuizzes: recent.map((r) => ({
              title: r.title,
              course: r.course,
              percent: round1(r.percent),
              teacherFeedback: r.feedback,
            })),
          };
        }),
      );
    });
  }
}
