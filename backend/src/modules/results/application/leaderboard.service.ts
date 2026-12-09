import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  DEFAULT_WEIGHTS,
  PARTS,
  type Part,
  type Raw,
  rankClass,
  type Weights,
} from './leaderboard-score.js';

/** Staff ranking a class: `all` (results:manage/approve/publish) sees every class, others the classes they teach. */
export type BoardScope = Actor & { all: boolean };

/** Points taken off the behaviour part for each resolved or closed incident about the student. */
const INCIDENT_PENALTY = 5;

interface Period {
  termId: string | null;
  name: string;
  from: string;
  to: string;
  /** Terms whose aptitude ratings count. */
  termIds: string[];
  sessionId: string | null;
}

const teaches = (userId: string, cls: SQL) => sql`(${cls}.class_teacher_user_id = ${userId}
  or exists (select 1 from class_subjects cs where cs.class_id = ${cls}.id and cs.teacher_user_id = ${userId}))`;

@Injectable()
export class LeaderboardService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** This school year's classes the person may rank. */
  classes(s: BoardScope) {
    return this.tenant(
      s,
      async (tx) =>
        (
          await tx.execute<{ id: string; name: string }>(sql`
          select c.id, c.name || ' · ' || sec.name as name from classes c join sections sec on sec.id = c.section_id
          where (c.session_id is null or c.session_id in (select id from academic_sessions where is_current))
            ${s.all ? sql`` : sql`and ${teaches(s.userId, sql`c`)}`}
          order by c.level nulls last, c.name, sec.name`)
        ).rows,
    );
  }

  weights(a: Actor) {
    return this.tenant(a, (tx) => this.loadWeights(tx));
  }

  setWeights(a: Actor, w: Weights) {
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`
        insert into institution_settings (institution_id, leaderboard_weights)
        values (${a.institutionId}, ${JSON.stringify(w)}::jsonb)
        on conflict (institution_id) do update set leaderboard_weights = excluded.leaderboard_weights, updated_at = now()`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'leaderboard.weights_changed',
        meta: { ...w },
      });
    });
  }

  private async loadWeights(tx: Tx): Promise<Weights> {
    const [r] = (
      await tx.execute<{ w: Partial<Weights> | null }>(
        sql`select leaderboard_weights as w from institution_settings where institution_id = current_setting('app.tenant_id')::uuid`,
      )
    ).rows;
    return Object.fromEntries(
      PARTS.map((p) => [p, Number(r?.w?.[p] ?? DEFAULT_WEIGHTS[p]) || 0]),
    ) as Weights;
  }

  /** The whole class with each part, for staff. */
  board(s: BoardScope, classId: string, termId?: string) {
    return this.tenant(s, async (tx) => {
      const cls = await this.klass(tx, classId);
      if (!s.all) {
        const ok = await tx.execute(
          sql`select 1 from classes c where c.id = ${classId} and ${teaches(s.userId, sql`c`)}`,
        );
        if (!ok.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      }
      return this.compute(tx, cls, termId);
    });
  }

  /** A student's (or a guardian's linked child's) class: the top 10 and their own place. */
  mine(a: Actor, studentId: string | undefined, termId?: string) {
    return this.tenant(a, async (tx) => {
      const who = studentId ?? a.userId;
      if (who !== a.userId) {
        const linked = await tx.execute(
          sql`select 1 from guardian_links where guardian_user_id = ${a.userId} and student_user_id = ${who}`,
        );
        if (!linked.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      }
      const [e] = (
        await tx.execute<{ class_id: string }>(sql`
          select class_id from class_enrolments where student_user_id = ${who} and status = 'enrolled'
          order by created_at desc limit 1`)
      ).rows;
      if (!e) return null;
      const b = await this.compute(tx, await this.klass(tx, e.class_id), termId);
      const me = b.rows.find((r) => r.userId === who);
      return {
        class: b.class,
        period: b.period,
        terms: b.terms,
        top: b.rows
          .filter((r) => r.rank <= 10)
          .slice(0, 10)
          .map((r) => ({ rank: r.rank, name: r.name, score: r.score, you: r.userId === who })),
        you: me ? { rank: me.rank, score: me.score, of: b.rows.length } : null,
      };
    });
  }

  private async klass(tx: Tx, id: string) {
    const [c] = (
      await tx.execute<{
        id: string;
        name: string;
        session_id: string | null;
        campus_id: string;
      }>(sql`
        select c.id, c.name || ' · ' || sec.name as name, c.session_id, c.campus_id
        from classes c join sections sec on sec.id = c.section_id where c.id = ${id}`)
    ).rows;
    if (!c) throw new AppError('RESOURCE_NOT_FOUND');
    return c;
  }

  /** A term, the whole school year (`year`), or by default the current term (the year when none is current). */
  private async period(
    tx: Tx,
    cls: { session_id: string | null; campus_id: string },
    termId?: string,
  ) {
    const [session] = (
      await tx.execute<{ id: string; name: string; from: string; to: string }>(sql`
        select id, name, starts_on::text as from, ends_on::text as to from academic_sessions
        where ${cls.session_id ? sql`id = ${cls.session_id}` : sql`is_current`}
        order by campus_id nulls last limit 1`)
    ).rows;
    const terms = session
      ? (
          await tx.execute<{
            id: string;
            name: string;
            from: string;
            to: string;
            current: boolean;
          }>(sql`
            select id, name, starts_on::text as from, ends_on::text as to, is_current as current from terms
            where session_id = ${session.id} order by starts_on`)
        ).rows
      : [];
    const pick =
      termId === 'year'
        ? undefined
        : termId
          ? terms.find((t) => t.id === termId)
          : terms.find((t) => t.current);
    if (termId && termId !== 'year' && !pick) throw new AppError('RESOURCE_NOT_FOUND');
    const period: Period = pick
      ? {
          termId: pick.id,
          name: pick.name,
          from: pick.from,
          to: pick.to,
          termIds: [pick.id],
          sessionId: session?.id ?? null,
        }
      : {
          termId: null,
          name: session ? `${session.name} (whole year)` : 'Whole year',
          from: session?.from ?? '1900-01-01',
          to: session?.to ?? '2999-12-31',
          termIds: terms.map((t) => t.id),
          sessionId: session?.id ?? null,
        };
    return { period, terms: terms.map((t) => ({ id: t.id, name: t.name })) };
  }

  private async compute(
    tx: Tx,
    cls: { id: string; name: string; session_id: string | null; campus_id: string },
    termId?: string,
  ) {
    const { period: p, terms } = await this.period(tx, cls, termId);
    const weights = await this.loadWeights(tx);
    const students = (
      await tx.execute<{ id: string; name: string }>(sql`
        select u.id, u.display_name as name from class_enrolments ce join users u on u.id = ce.student_user_id
        where ce.class_id = ${cls.id} and ce.status = 'enrolled'`)
    ).rows;
    const ids = students.map((x) => x.id);
    const enrolled = sql`(${inList(ids)})`;
    const map = async (q: SQL) =>
      new Map(
        (await tx.execute<{ id: string; pct: number | null }>(q)).rows
          .filter((r) => r.pct !== null)
          .map((r) => [r.id, Number(r.pct)]),
      );
    // Published course assessments of one kind, in the period; an unmarked student counts 0.
    const assessed = (kind: string) =>
      map(sql`
        select e.student_user_id as id, avg(coalesce(r.marks, 0) / a.total_marks * 100)::float8 as pct
        from assessments a join courses co on co.id = a.course_id
        join enrollments e on e.course_id = a.course_id and e.student_user_id in ${enrolled}
        left join results r on r.assessment_id = a.id and r.student_user_id = e.student_user_id
        where co.class_id = ${cls.id} and a.kind = ${kind} and a.published
          and coalesce(a.due_on, a.created_at::date) between ${p.from}::date and ${p.to}::date
        group by e.student_user_id`);
    const examPeriod = p.termId
      ? sql`e.term_id = ${p.termId}`
      : p.sessionId
        ? sql`e.session_id = ${p.sessionId}`
        : sql`true`;
    const [schoolExams, courseExams, tests, quizzes, attendance, homework, ratings, incidents] =
      await Promise.all([
        map(sql`
          select m.student_user_id as id,
            (sum(case when m.absent then 0 else coalesce(m.marks, 0) end) / nullif(sum(pp.max_marks), 0) * 100)::float8 as pct
          from exams e join exam_papers pp on pp.exam_id = e.id
          join exam_marks m on m.exam_id = e.id and m.subject_id = pp.subject_id
          where e.class_id = ${cls.id} and e.status = 'published' and ${examPeriod} and m.student_user_id in ${enrolled}
          group by m.student_user_id`),
        assessed('exam'),
        assessed('test'),
        assessed('quiz'),
        map(sql`
          select student_user_id as id,
            (count(*) filter (where status in ('present', 'late'))::float8
              / nullif(count(*) filter (where status <> 'leave'), 0) * 100) as pct
          from class_attendance where class_id = ${cls.id} and on_date between ${p.from}::date and ${p.to}::date
            and student_user_id in ${enrolled}
          group by student_user_id`),
        map(sql`
          select s.id, (count(hs.homework_id)::float8 / count(h.id) * 100) as pct
          from homework h cross join (select unnest(array[${inList(ids)}]::uuid[]) as id) s
          left join homework_submissions hs on hs.homework_id = h.id and hs.student_user_id = s.id
          where h.class_id = ${cls.id} and h.due_on between ${p.from}::date and ${p.to}::date
          group by s.id`),
        p.termIds.length
          ? map(sql`
              select ar.student_user_id as id, avg(ar.rating::float8 / sk.max_rating * 100) as pct
              from aptitude_ratings ar join aptitude_skills sk on sk.id = ar.skill_id
              where ar.term_id in (${inList(p.termIds)}) and ar.student_user_id in ${enrolled}
              group by ar.student_user_id`)
          : Promise.resolve(new Map<string, number>()),
        map(sql`
          select subject_user_id as id, count(*)::float8 as pct from incidents
          where subject_user_id in ${enrolled} and status in ('resolved', 'closed')
            and occurred_at::date between ${p.from}::date and ${p.to}::date
          group by subject_user_id`),
      ]);
    const behaviourUsed = ratings.size > 0 || incidents.size > 0;
    const raw: Raw[] = students.map((st) => {
      const ex = [schoolExams.get(st.id), courseExams.get(st.id)].filter(
        (v): v is number => v !== undefined,
      );
      const parts: Partial<Record<Part, number | null>> = {
        exams: ex.length ? ex.reduce((a, b) => a + b, 0) / ex.length : null,
        tests: tests.get(st.id) ?? null,
        quizzes: quizzes.get(st.id) ?? null,
        attendance: attendance.get(st.id) ?? null,
        homework: homework.get(st.id) ?? null,
        // Not rated counts as full marks; each confirmed incident takes points off.
        behaviour: behaviourUsed
          ? (ratings.get(st.id) ?? 100) - INCIDENT_PENALTY * (incidents.get(st.id) ?? 0)
          : null,
      };
      return { userId: st.id, name: st.name, parts };
    });
    const { used, rows } = rankClass(raw, weights);
    return {
      class: { id: cls.id, name: cls.name },
      period: { termId: p.termId, name: p.name, from: p.from, to: p.to },
      terms,
      weights,
      parts: used,
      rows,
    };
  }
}
