import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import type { Scope } from '../../courses/application/courses.service.js';
import {
  award,
  evaluateBadges,
  recordSkill,
  touchActivity,
  type Who,
} from '../../learning/application/events.js';
import {
  ACTIVITIES,
  type ActivityId,
  forChild,
  type Generated,
  generate,
  isActivity,
  QUESTIONS_PER_SESSION,
} from './catalog.js';

/** Rewarded sessions allowed in any 24 hours, so practice cannot be farmed for points. */
const REWARDED_PER_DAY = 3;

@Injectable()
export class LiteracyService {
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

  // ── Teacher ────────────────────────────────────────────────────────────

  /** Gives an activity to a class and/or named students (only active students; the rest are skipped). */
  assign(
    s: Scope,
    input: {
      activity: string;
      level: number;
      dueOn?: string | null;
      classId?: string;
      studentIds?: string[];
    },
  ) {
    return this.tenant(s, async (tx) => {
      if (!isActivity(input.activity)) throw invalid('activity', 'choose one of the activities');
      const campus = 'campusId' in s.campus ? s.campus.campusId : undefined;
      if (!campus) throw new AppError('CAMPUS_NOT_SELECTED');
      const fromClass = input.classId
        ? (
            await tx.execute<{ id: string }>(
              sql`select student_user_id as id from class_enrolments where class_id = ${input.classId} and status = 'enrolled'`,
            )
          ).rows.map((r) => r.id)
        : [];
      const all = [...new Set([...fromClass, ...(input.studentIds ?? [])])];
      if (!all.length) throw invalid('studentIds', 'choose a class or some students');
      const active = (
        await tx.execute<{ id: string }>(sql`
          select s.user_id as id from students s join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
          where s.user_id in (${inList(all)}) and s.archived_at is null`)
      ).rows.map((r) => r.id);
      if (!active.length)
        throw invalid('studentIds', 'none of these students can take activities yet');
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into literacy_assignments (institution_id, campus_id, activity, level, due_on, created_by)
          values (${s.institutionId}, ${campus}, ${input.activity}, ${input.level}, ${input.dueOn ?? null}, ${s.userId}) returning id`)
      ).rows;
      const id = (row as { id: string }).id;
      for (const stu of active) {
        await tx.execute(
          sql`insert into literacy_assignees (institution_id, campus_id, assignment_id, student_user_id) values (${s.institutionId}, ${campus}, ${id}, ${stu})`,
        );
      }
      const name = ACTIVITIES.find((x) => x.id === input.activity)?.name ?? input.activity;
      await notifyUsers(tx, s.institutionId, active, {
        kind: 'literacy',
        title: `New activity: ${name}`,
        body: `Level ${input.level}${input.dueOn ? `, due ${input.dueOn}` : ''}.`,
        link: '/literacy',
        campusId: campus,
      });
      await recordAudit(tx, {
        institutionId: s.institutionId,
        actorUserId: s.userId,
        action: 'literacy.assigned',
        entityType: 'literacy_assignment',
        entityId: id,
        meta: { students: active.length },
      });
      return { id, assigned: active.length, skipped: all.length - active.length };
    });
  }

  /** Assignments I gave (an administrator: all), with how many students have finished each. */
  assignments(s: Scope) {
    return this.tenant(s, async (tx) => {
      const r = await tx.execute<{
        id: string;
        activity: string;
        level: number;
        due_on: string | null;
        students: number;
        done: number;
      }>(sql`
        select a.id, a.activity, a.level, a.due_on::text, 
          (select count(*)::int from literacy_assignees x where x.assignment_id = a.id) as students,
          (select count(distinct se.student_user_id)::int from literacy_sessions se where se.assignment_id = a.id and se.completed_at is not null) as done
        from literacy_assignments a ${s.all ? sql`` : sql`where a.created_by = ${s.userId}`} order by a.created_at desc`);
      return r.rows.map((x) => ({
        id: x.id,
        activity: x.activity,
        level: x.level,
        dueOn: x.due_on,
        students: x.students,
        done: x.done,
      }));
    });
  }

  /** Who has done an assignment, and how well. */
  review(s: Scope, id: string) {
    return this.tenant(s, async (tx) => {
      const [a] = (
        await tx.execute<{
          activity: string;
          level: number;
          due_on: string | null;
          created_by: string;
        }>(
          sql`select activity, level, due_on::text, created_by from literacy_assignments where id = ${id}`,
        )
      ).rows;
      if (!a || (!s.all && a.created_by !== s.userId)) throw new AppError('RESOURCE_NOT_FOUND');
      const students = (
        await tx.execute<{
          id: string;
          name: string;
          attempts: number;
          best: number | null;
          total: number | null;
          last: string | null;
        }>(sql`
          select x.student_user_id as id, u.display_name as name,
            count(se.id) filter (where se.completed_at is not null)::int as attempts, max(se.score) as best, max(se.total) as total,
            (to_json(max(se.completed_at))#>>'{}') as last
          from literacy_assignees x join users u on u.id = x.student_user_id
          left join literacy_sessions se on se.assignment_id = x.assignment_id and se.student_user_id = x.student_user_id
          where x.assignment_id = ${id} group by x.student_user_id, u.display_name order by u.display_name`)
      ).rows;
      return {
        assignment: { id, activity: a.activity, level: a.level, dueOn: a.due_on },
        students: students.map((x) => ({
          userId: x.id,
          name: x.name,
          attempts: x.attempts,
          best: x.best,
          total: x.total ?? QUESTIONS_PER_SESSION,
          lastAt: x.last,
        })),
      };
    });
  }

  // ── Student ────────────────────────────────────────────────────────────

  /** Activities assigned to me, and my progress at each activity and level. */
  mine(a: Actor) {
    return this.tenant(a, async (tx) => {
      const assigned = (
        await tx.execute<{
          id: string;
          activity: string;
          level: number;
          due_on: string | null;
          done: boolean;
          best: number | null;
        }>(sql`
          select la.id, la.activity, la.level, la.due_on::text,
            exists (select 1 from literacy_sessions s where s.assignment_id = la.id and s.student_user_id = ${a.userId} and s.completed_at is not null) as done,
            (select max(score) from literacy_sessions s where s.assignment_id = la.id and s.student_user_id = ${a.userId}) as best
          from literacy_assignees x join literacy_assignments la on la.id = x.assignment_id
          where x.student_user_id = ${a.userId} order by done, la.due_on nulls last, la.created_at desc`)
      ).rows;
      const progress = (
        await tx.execute<{
          activity: string;
          level: number;
          attempts: number;
          best: number | null;
          last: string | null;
        }>(sql`
          select activity, level, count(*) filter (where completed_at is not null)::int as attempts, max(score) as best, (to_json(max(completed_at))#>>'{}') as last
          from literacy_sessions where student_user_id = ${a.userId} group by activity, level order by activity, level`)
      ).rows;
      return {
        activities: ACTIVITIES,
        assignments: assigned.map((x) => ({
          id: x.id,
          activity: x.activity,
          level: x.level,
          dueOn: x.due_on,
          done: x.done,
          best: x.best,
        })),
        progress: progress.map((p) => ({
          activity: p.activity,
          level: p.level,
          attempts: p.attempts,
          best: p.best,
          total: QUESTIONS_PER_SESSION,
          lastAt: p.last,
        })),
      };
    });
  }

  /** Starts ten new questions, or resumes the unfinished go at the same activity and level. */
  start(a: Actor, input: { activity: string; level: number; assignmentId?: string }) {
    return this.tenant(a, async (tx) => {
      const who = await this.whoIs(tx, a);
      let { activity, level } = input;
      if (input.assignmentId) {
        const [x] = (
          await tx.execute<{ activity: string; level: number }>(sql`
            select la.activity, la.level from literacy_assignments la join literacy_assignees x on x.assignment_id = la.id
            where la.id = ${input.assignmentId} and x.student_user_id = ${a.userId}`)
        ).rows;
        if (!x) throw new AppError('RESOURCE_NOT_FOUND');
        ({ activity, level } = x);
      }
      if (!isActivity(activity)) throw invalid('activity', 'choose one of the activities');
      const open = await tx.execute<{ id: string }>(sql`
        select id from literacy_sessions where student_user_id = ${a.userId} and activity = ${activity} and level = ${level}
          and assignment_id is not distinct from ${input.assignmentId ?? null}::uuid and completed_at is null limit 1`);
      if (open.rows[0]) return { id: open.rows[0].id };
      const seed = randomInt(1, 2_147_483_647);
      const questions = generate(activity as ActivityId, level, seed);
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into literacy_sessions (institution_id, campus_id, student_user_id, assignment_id, activity, level, seed, questions, total)
          values (${who.institutionId}, ${who.campusId}, ${a.userId}, ${input.assignmentId ?? null}, ${activity}, ${level}, ${seed}, ${JSON.stringify(questions)}::jsonb, ${questions.length}) returning id`)
      ).rows;
      return { id: (row as { id: string }).id };
    });
  }

  private async own(tx: Tx, a: Actor, id: string, lock = false) {
    const [s] = (
      await tx.execute<{
        id: string;
        activity: string;
        level: number;
        questions: Generated[];
        answers: Record<string, string> | null;
        score: number | null;
        total: number;
        completed: boolean;
      }>(sql`
        select id, activity, level, questions, answers, score, total, completed_at is not null as completed
        from literacy_sessions where id = ${id} and student_user_id = ${a.userId} ${lock ? sql`for update` : sql``}`)
    ).rows;
    if (!s) throw new AppError('RESOURCE_NOT_FOUND');
    return s;
  }

  /** The questions without answers, or (once finished) the result with the right answers shown. */
  session(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const s = await this.own(tx, a, id);
      if (!s.completed)
        return {
          id,
          activity: s.activity,
          level: s.level,
          completed: false as const,
          questions: forChild(s.questions),
        };
      return {
        id,
        activity: s.activity,
        level: s.level,
        completed: true as const,
        ...this.result(s),
      };
    });
  }

  private result(s: {
    questions: Generated[];
    answers: Record<string, string> | null;
    score: number | null;
    total: number;
  }) {
    return {
      score: s.score as number,
      total: s.total,
      review: s.questions.map((q) => ({
        id: q.id,
        prompt: q.prompt,
        display: q.display,
        options: q.options,
        correctId: q.correctId,
        yourId: s.answers?.[q.id] ?? null,
        correct: s.answers?.[q.id] === q.correctId,
      })),
    };
  }

  /**
   * Marks the session on the server. Points are one per correct answer, for the first three
   * sessions in any 24 hours; the skill record and any badges are updated either way. Finishing
   * twice just shows the stored result.
   */
  finish(a: Actor, id: string, answers: Record<string, string>) {
    return this.tenant(a, async (tx) => {
      const s = await this.own(tx, a, id, true);
      if (s.completed) return { ...this.result(s), points: 0, badges: [] as string[] };
      const ids = new Map(s.questions.map((q) => [q.id, q]));
      for (const [qid, opt] of Object.entries(answers)) {
        const q = ids.get(qid);
        if (!q || !q.options.some((o) => o.id === opt))
          throw invalid(`answers.${qid}`, 'not an option of this question');
      }
      const score = s.questions.filter((q) => answers[q.id] === q.correctId).length;
      await tx.execute(
        sql`update literacy_sessions set answers = ${JSON.stringify(answers)}::jsonb, score = ${score}, completed_at = now() where id = ${id}`,
      );
      const who = await this.whoIs(tx, a);
      const recent =
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from point_events where student_user_id = ${a.userId} and kind = 'literacy' and created_at > now() - interval '24 hours'`,
          )
        ).rows[0]?.n ?? 0;
      const given =
        recent < REWARDED_PER_DAY &&
        (await award(tx, who, { kind: 'literacy', ref: id, points: score }));
      await touchActivity(tx, who);
      for (const q of s.questions)
        await recordSkill(
          tx,
          who,
          `literacy.${s.activity}`,
          null,
          answers[q.id] === undefined ? null : answers[q.id] === q.correctId ? 1 : 0,
        );
      const badges = await evaluateBadges(tx, who);
      const done = { questions: s.questions, answers, score, total: s.total };
      return { ...this.result(done), points: given ? score : 0, badges };
    });
  }
}
