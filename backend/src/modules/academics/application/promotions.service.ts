import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { CLASS_LEVELS, promotions } from '../infrastructure/schema.js';
import { AcademicsService, enrolInTx, todayFor } from './academics.service.js';

type Move = 'promoted' | 'repeated' | 'graduated';
type Enrolled = {
  enrolment_id: string;
  user_id: string;
  name: string;
  hold_back: boolean;
  class_id: string;
  class_name: string;
  level: number | null;
  campus_id: string;
  section_name: string;
};
type Target = {
  id: string;
  name: string;
  level: number;
  campus_id: string;
  section_name: string;
};
type ClassRow = Omit<Target, 'level'> & { level: number | null };
interface Plan {
  year: { id: string; name: string; isCurrent: boolean; campusId: string | null };
  next: { id: string; name: string } | null;
  /** The next year has no classes yet: the rollover copies this year's structure first. */
  copy: boolean;
  moves: { s: Enrolled; action: Move; to: Target | null }[];
  unresolved: { userId: string; name: string; className: string; reason: string }[];
}
const levelName = (l: number) => CLASS_LEVELS[l] ?? `level ${l}`;
/** A class name without its level: "Grade 8 - A" -> "a", "KG" -> "". */
const suffix = (name: string) =>
  name
    .replace(
      /^\s*((grade|class)\s*\d+|pg|play\s*group|nursery|kg|kindergarten|prep)\b[\s\-–]*/i,
      '',
    )
    .trim()
    .toLowerCase();
const AUTO_NOTE = 'Automatic year-end promotion';
/** How often one API process looks for an ended year per organization. */
const AUTO_CHECK_MS = 15 * 60_000;

export interface Decision {
  studentUserId: string;
  action: 'promoted' | 'repeated' | 'transferred' | 'left';
  toClassId?: string;
  note?: string;
}

@Injectable()
export class PromotionsService extends TenantService {
  private readonly log = new Logger('Promotions');
  private readonly lastAutoCheck = new Map<string, number>();

  constructor(
    @Inject(Db) db: Db,
    @Inject(AcademicsService) private readonly academics: AcademicsService,
  ) {
    super(db);
  }

  /** Students enrolled in a class for a session, with their average result and attendance to inform the decision. */
  candidates(a: Actor, classId: string, sessionId: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        user_id: string;
        name: string;
        roll_no: string | null;
        att: number | null;
        hold_back: boolean;
        hold_note: string | null;
      }>(sql`
        select e.student_user_id as user_id, u.display_name as name, e.roll_no, e.hold_back, e.hold_note,
          (select round(100.0 * count(*) filter (where ca.status in ('present','late')) / nullif(count(*), 0))::int
             from class_attendance ca where ca.student_user_id = e.student_user_id and ca.class_id = e.class_id) as att
        from class_enrolments e join users u on u.id = e.student_user_id
        join memberships m on m.institution_id = e.institution_id and m.user_id = e.student_user_id and m.status = 'active'
        join students st on st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is null
        where e.class_id = ${classId} and e.session_id = ${sessionId} and e.status = 'enrolled'
        order by nullif(regexp_replace(e.roll_no, '\\D', '', 'g'), '')::int nulls last, u.display_name`);
      return r.rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        rollNo: x.roll_no,
        attendancePercent: x.att,
        holdBack: x.hold_back,
        holdNote: x.hold_note,
      }));
    });
  }

  /**
   * Applies an administrator's decisions in one transaction. Nothing is promoted automatically:
   * every student needs an explicit decision. Old enrolments stay as history.
   */
  decide(
    a: Actor,
    input: {
      fromSessionId: string;
      toSessionId: string;
      fromClassId: string;
      decisions: Decision[];
    },
  ) {
    return this.tenant(a, async (tx) => {
      const counts = { promoted: 0, repeated: 0, transferred: 0, left: 0 };
      for (const d of input.decisions) {
        const [enr] = (
          await tx.execute<{ id: string }>(sql`
          select id from class_enrolments where session_id = ${input.fromSessionId} and class_id = ${input.fromClassId}
            and student_user_id = ${d.studentUserId} and status = 'enrolled' for update`)
        ).rows;
        if (!enr) throw new AppError('STUDENT_NOT_IN_CLASS');
        let toClassId: string | null = null;
        let toSessionId: string | null = null;
        if (d.action === 'promoted' || d.action === 'repeated') {
          if (input.toSessionId === input.fromSessionId)
            throw new AppError('VALIDATION_FAILED', [
              { path: 'toSessionId', message: 'promotion needs a different session' },
            ]);
          // Each year has its own classes: repeating means the same-named class of the new year
          // (or the same class, for classes made before years existed).
          toClassId = d.toClassId ?? null;
          if (!toClassId && d.action === 'repeated') {
            const [o] = (
              await tx.execute<{ session_id: string | null }>(
                sql`select session_id from classes where id = ${input.fromClassId}`,
              )
            ).rows;
            const [same] = (
              await tx.execute<{ id: string }>(sql`
                select n.id from classes o join classes n on n.name = o.name and n.campus_id = o.campus_id
                  and n.session_id = ${input.toSessionId}
                where o.id = ${input.fromClassId}`)
            ).rows;
            // A class made before years existed has no year, so it can simply be repeated.
            toClassId = same?.id ?? (o?.session_id ? null : input.fromClassId);
            if (!toClassId)
              throw new AppError('VALIDATION_FAILED', [
                {
                  path: 'toClassId',
                  message: 'the new year has no class with this name: copy the structure first',
                },
              ]);
          }
          if (!toClassId)
            throw new AppError('VALIDATION_FAILED', [{ path: 'toClassId', message: 'required' }]);
          toSessionId = input.toSessionId;
          await tx.execute(
            sql`update class_enrolments set status = 'completed' where id = ${enr.id}`,
          );
          await enrolInTx(tx, a, toClassId, [d.studentUserId], toSessionId, { strict: true });
        } else if (d.action === 'transferred') {
          if (!d.toClassId)
            throw new AppError('VALIDATION_FAILED', [{ path: 'toClassId', message: 'required' }]);
          toClassId = d.toClassId;
          toSessionId = input.fromSessionId;
          // Same session, different class: move the enrolment (history is the promotion record).
          await tx.execute(sql`delete from class_enrolments where id = ${enr.id}`);
          await enrolInTx(tx, a, toClassId, [d.studentUserId], toSessionId, { strict: true });
        } else {
          await tx.execute(
            sql`update class_enrolments set status = 'transferred_out' where id = ${enr.id}`,
          );
        }
        await tx.insert(promotions).values({
          institutionId: a.institutionId,
          studentUserId: d.studentUserId,
          fromSessionId: input.fromSessionId,
          fromClassId: input.fromClassId,
          toSessionId,
          toClassId,
          action: d.action,
          note: d.note ?? null,
          decidedBy: a.userId,
        });
        counts[d.action]++;
      }
      await this.audit(tx, a, 'promotions.decided', 'class', input.fromClassId, counts);
      return counts;
    });
  }

  history(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          student: string;
          action: string;
          from_class: string;
          to_class: string | null;
          from_session: string;
          to_session: string | null;
          decided_at: string;
          decided_by: string;
          note: string | null;
        }>(sql`
          select p.id, u.display_name as student, p.action, fc.name as from_class, tc.name as to_class,
                 fs.name as from_session, ts.name as to_session, p.decided_at::text, d.display_name as decided_by, p.note
          from promotions p join users u on u.id = p.student_user_id join classes fc on fc.id = p.from_class_id
          left join classes tc on tc.id = p.to_class_id join academic_sessions fs on fs.id = p.from_session_id
          left join academic_sessions ts on ts.id = p.to_session_id join users d on d.id = p.decided_by
          order by p.decided_at desc limit 500`)
      ).rows.map((x) => ({
        id: x.id,
        student: x.student,
        action: x.action,
        fromClass: x.from_class,
        toClass: x.to_class,
        fromSession: x.from_session,
        toSession: x.to_session,
        decidedAt: x.decided_at,
        decidedBy: x.decided_by,
        note: x.note,
      })),
    );
  }

  /** Counts by session transition and action: the promotion report. */
  report(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          from_session: string;
          to_session: string | null;
          action: string;
          n: number;
        }>(sql`
          select fs.name as from_session, ts.name as to_session, p.action, count(*)::int as n
          from promotions p join academic_sessions fs on fs.id = p.from_session_id
          left join academic_sessions ts on ts.id = p.to_session_id
          group by 1, 2, 3 order by 1, 2, 3`)
      ).rows.map((x) => ({
        fromSession: x.from_session,
        toSession: x.to_session,
        action: x.action,
        count: x.n,
      })),
    );
  }

  /** Marks (or clears) "do not promote": at year end the student repeats their class's level. */
  hold(
    a: Actor,
    input: { sessionId: string; studentUserId: string; holdBack: boolean; note?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
        update class_enrolments set hold_back = ${input.holdBack},
          hold_note = ${input.holdBack ? (input.note ?? null) : null}
        where session_id = ${input.sessionId} and student_user_id = ${input.studentUserId}
          and status = 'enrolled'
        returning id`);
      if (!r.rows[0]) throw new AppError('STUDENT_NOT_IN_CLASS');
      await this.audit(tx, a, 'promotions.hold_set', 'class_enrolment', r.rows[0].id, {
        holdBack: input.holdBack,
      });
    });
  }

  /** What "Promote all classes" would do, without changing anything. */
  preview(a: Actor, fromSessionId: string) {
    return this.tenant(a, async (tx) => summary(await this.plan(tx, fromSessionId)));
  }

  /**
   * Year-end rollover: every class of the year moves up one level into the next year; held-back
   * students repeat their level; the top class of each campus graduates to Alumni. Students it
   * cannot place are left as they are and reported. Running it again changes nothing.
   */
  rollover(a: Actor, fromSessionId: string, opts: { auto?: boolean } = {}) {
    return this.tenant(a, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`rollover:${a.institutionId}`}, 0))`,
      );
      let p = await this.plan(tx, fromSessionId);
      const next = p.next;
      if (!next)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'fromSessionId', message: 'create the next academic year first' },
        ]);
      if (p.copy) {
        await this.academics.copyInto(tx, a, next.id, { fromSessionId, includeTeachers: false });
        p = await this.plan(tx, fromSessionId);
      }
      const note = opts.auto ? AUTO_NOTE : null;
      const record = (m: Plan['moves'][number]) =>
        tx.insert(promotions).values({
          institutionId: a.institutionId,
          campusId: m.s.campus_id,
          studentUserId: m.s.user_id,
          fromSessionId,
          fromClassId: m.s.class_id,
          toSessionId: m.to ? next.id : null,
          toClassId: m.to?.id ?? null,
          action: m.action,
          note,
          decidedBy: a.userId,
        });
      const done = { promoted: 0, repeated: 0, graduated: 0 };
      // Each new class takes its promoted students first, then those repeating its level.
      const byClass = new Map<string, Plan['moves']>();
      for (const m of p.moves) {
        if (!m.to) continue;
        const list = byClass.get(m.to.id) ?? [];
        list.push(m);
        byClass.set(m.to.id, list);
      }
      for (const [classId, moves] of byClass) {
        moves.sort(
          (x, y) =>
            Number(x.action === 'repeated') - Number(y.action === 'repeated') ||
            x.s.name.localeCompare(y.s.name),
        );
        try {
          // A savepoint, so one full class does not undo the rest of the year.
          await tx.transaction((sp) =>
            enrolInTx(
              sp,
              a,
              classId,
              moves.map((m) => m.s.user_id),
              next.id,
              { strict: true },
            ),
          );
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
          const why =
            e.code === 'ACADEMICS_CLASS_FULL'
              ? `${moves[0]?.to?.name} is full`
              : e.code === 'ACADEMICS_ALREADY_ENROLLED'
                ? `already has a class in ${next.name}`
                : e.code;
          for (const m of moves)
            p.unresolved.push({
              userId: m.s.user_id,
              name: m.s.name,
              className: m.s.class_name,
              reason: why,
            });
          continue;
        }
        for (const m of moves) {
          await tx.execute(
            sql`update class_enrolments set status = 'completed' where id = ${m.s.enrolment_id}`,
          );
          await record(m);
          done[m.action]++;
        }
      }
      for (const m of p.moves) {
        if (m.action !== 'graduated') continue;
        await tx.execute(
          sql`update class_enrolments set status = 'completed' where id = ${m.s.enrolment_id}`,
        );
        await tx.execute(
          sql`update memberships set status = 'alumni' where user_id = ${m.s.user_id} and status = 'active'`,
        );
        await record(m);
        done.graduated++;
      }
      // An organization-wide year is shared by every campus: only someone at organization level
      // (or the automatic run) moves it on, so one campus cannot end the year for the others.
      const madeCurrent =
        p.year.isCurrent && (p.year.campusId !== null || !('campusId' in a.campus));
      if (madeCurrent) {
        await tx.execute(
          sql`update academic_sessions set is_current = false where id = ${fromSessionId}`,
        );
        await tx.execute(sql`update academic_sessions set is_current = true where id = ${next.id}`);
      }
      await this.audit(tx, a, 'promotions.rollover', 'academic_session', fromSessionId, {
        toSessionId: next.id,
        ...done,
        unresolved: p.unresolved.length,
        auto: Boolean(opts.auto),
      });
      return {
        year: p.year.name,
        nextYear: next.name,
        ...done,
        madeCurrent,
        unresolved: p.unresolved,
      };
    });
  }

  /**
   * The automatic trigger: the first request after a current year's last day rolls it over, when a
   * next year exists. Runs at most every AUTO_CHECK_MS per organization; never throws.
   */
  async autoRollover(institutionId: string): Promise<void> {
    const now = Date.now();
    if (now - (this.lastAutoCheck.get(institutionId) ?? 0) < AUTO_CHECK_MS) return;
    this.lastAutoCheck.set(institutionId, now);
    try {
      const due = await this.db.withTenant(
        { tenantId: institutionId, campus: ALL_CAMPUSES },
        async (tx) => {
          const today = await todayFor(tx);
          const owner = (
            await tx.execute<{ user_id: string }>(sql`
              select m.user_id from memberships m join membership_roles mr on mr.membership_id = m.id
              join roles r on r.id = mr.role_id and r.key = 'owner'
              where m.status = 'active' order by m.created_at limit 1`)
          ).rows[0];
          const years = (
            await tx.execute<{ id: string }>(sql`
              select y.id from academic_sessions y
              where y.is_current and y.ends_on < ${today}::date
                and exists (select 1 from academic_sessions n where n.id <> y.id
                  and n.campus_id is not distinct from y.campus_id and n.starts_on > y.starts_on)`)
          ).rows;
          return owner ? years.map((y) => ({ yearId: y.id, ownerId: owner.user_id })) : [];
        },
      );
      for (const d of due)
        await this.rollover({ institutionId, userId: d.ownerId, campus: ALL_CAMPUSES }, d.yearId, {
          auto: true,
        });
    } catch (e) {
      this.log.error(`automatic year-end promotion failed for ${institutionId}: ${String(e)}`);
    }
  }

  /** Current years whose last day has passed, and whether their next year exists yet (the banner). */
  endedYears(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      return (
        await tx.execute<{ id: string; name: string; ends_on: string; next_name: string | null }>(
          sql`
          select y.id, y.name, y.ends_on::text, (select n.name from academic_sessions n where n.id <> y.id
              and n.campus_id is not distinct from y.campus_id and n.starts_on > y.starts_on
              order by n.starts_on limit 1) as next_name
          from academic_sessions y where y.is_current and y.ends_on < ${today}::date`,
        )
      ).rows.map((x) => ({ id: x.id, name: x.name, endsOn: x.ends_on, nextYear: x.next_name }));
    });
  }

  /** Graduated students, newest first, each labelled with the year they finished. */
  alumni(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          user_id: string;
          name: string;
          username: string | null;
          last_class: string;
          section: string;
          year_id: string;
          year: string;
          graduated_at: string;
        }>(sql`
          select distinct on (p.student_user_id) p.student_user_id as user_id, u.display_name as name,
                 li.username, c.name as last_class, s.name as section, y.id as year_id, y.name as year,
                 p.decided_at::text as graduated_at
          from promotions p join users u on u.id = p.student_user_id
          join memberships m on m.institution_id = p.institution_id and m.user_id = p.student_user_id
            and m.status = 'alumni'
          join classes c on c.id = p.from_class_id join sections s on s.id = c.section_id
          join academic_sessions y on y.id = p.from_session_id
          left join login_identifiers li on li.institution_id = p.institution_id and li.user_id = p.student_user_id
          where p.action = 'graduated'
          order by p.student_user_id, p.decided_at desc`)
      ).rows
        .map((x) => ({
          userId: x.user_id,
          name: x.name,
          username: x.username,
          lastClass: x.last_class,
          section: x.section,
          yearId: x.year_id,
          year: x.year,
          graduatedAt: x.graduated_at,
        }))
        .sort((p, q) => q.graduatedAt.localeCompare(p.graduatedAt) || p.name.localeCompare(q.name)),
    );
  }

  /** Alumni this person may still look at: themselves, or their graduated children (/me reads). */
  ownedAlumni(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{ user_id: string; name: string }>(sql`
          select s.user_id, u.display_name as name from students s join users u on u.id = s.user_id
          join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'alumni'
          where s.user_id = ${a.userId}
             or s.user_id in (select gl.student_user_id from guardian_links gl where gl.guardian_user_id = ${a.userId})
          order by u.display_name`)
      ).rows.map((x) => ({ userId: x.user_id, name: x.name })),
    );
  }

  /** Who goes where; reads only. */
  private async plan(tx: Tx, fromSessionId: string): Promise<Plan> {
    const [y] = (
      await tx.execute<{
        id: string;
        name: string;
        is_current: boolean;
        campus_id: string | null;
        starts_on: string;
      }>(sql`select id, name, is_current, campus_id, starts_on::text from academic_sessions
             where id = ${fromSessionId}`)
    ).rows;
    if (!y) throw new AppError('RESOURCE_NOT_FOUND');
    const [next] = (
      await tx.execute<{ id: string; name: string }>(sql`
        select id, name from academic_sessions where id <> ${y.id}
          and campus_id is not distinct from ${y.campus_id} and starts_on > ${y.starts_on}::date
        order by starts_on limit 1`)
    ).rows;
    const classesOf = async (yearId: string) =>
      (
        await tx.execute<ClassRow>(sql`
          select c.id, c.name, c.level, c.campus_id, s.name as section_name
          from classes c join sections s on s.id = c.section_id where c.session_id = ${yearId}`)
      ).rows;
    const students = (
      await tx.execute<Enrolled>(sql`
        select e.id as enrolment_id, e.student_user_id as user_id, u.display_name as name, e.hold_back,
               c.id as class_id, c.name as class_name, c.level, c.campus_id, s.name as section_name
        from class_enrolments e join classes c on c.id = e.class_id join sections s on s.id = c.section_id
        join users u on u.id = e.student_user_id
        join memberships m on m.institution_id = e.institution_id and m.user_id = e.student_user_id and m.status = 'active'
        join students st on st.institution_id = e.institution_id and st.user_id = e.student_user_id and st.archived_at is null
        where e.session_id = ${fromSessionId} and e.status = 'enrolled'
        order by c.level nulls last, s.name, u.display_name`)
    ).rows;
    const mine = await classesOf(fromSessionId);
    const nextClasses = next ? await classesOf(next.id) : [];
    const copy = Boolean(next) && nextClasses.length === 0;
    // Before the copy, this year's own classes stand in for the ones the copy will make.
    const targets = (copy ? mine : nextClasses).filter((c): c is Target => c.level !== null);
    const top = new Map<string, number>();
    for (const c of [...mine, ...students]) {
      if (c.level === null) continue;
      top.set(c.campus_id, Math.max(top.get(c.campus_id) ?? -1, c.level));
    }
    // Parallel classes are told apart by what follows the level in the name ("Grade 8 A" ->
    // "Grade 9 A"); the section (year group) only breaks a tie, since Grade 8 may sit in Primary
    // and Grade 9 in Secondary.
    const one = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined);
    const find = (s: Enrolled, level: number) => {
      const same = targets.filter((t) => t.campus_id === s.campus_id && t.level === level);
      const mine = suffix(s.class_name);
      const named = same.filter((t) => suffix(t.name) === mine);
      return (
        one(named.filter((t) => t.section_name === s.section_name)) ??
        one(named) ??
        one(same.filter((t) => t.section_name === s.section_name)) ??
        one(same) ??
        null
      );
    };
    const plan: Plan = {
      year: { id: y.id, name: y.name, isCurrent: y.is_current, campusId: y.campus_id },
      next: next ?? null,
      copy,
      moves: [],
      unresolved: [],
    };
    for (const s of students) {
      const stuck = (reason: string) =>
        plan.unresolved.push({ userId: s.user_id, name: s.name, className: s.class_name, reason });
      if (s.level === null) {
        stuck('the class has no level (set it under Classes)');
        continue;
      }
      if (!s.hold_back && s.level === top.get(s.campus_id)) {
        plan.moves.push({ s, action: 'graduated', to: null });
        continue;
      }
      const level = s.hold_back ? s.level : s.level + 1;
      const to = find(s, level) ?? null;
      if (!next) continue; // counted as waiting for the next year in the summary
      if (!to) {
        stuck(`no matching ${levelName(level)} class in ${next.name}`);
        continue;
      }
      plan.moves.push({ s, action: s.hold_back ? 'repeated' : 'promoted', to });
    }
    return plan;
  }
}

/** The preview the confirmation shows: totals and each class's destination. */
function summary(p: Plan) {
  const counts = { promoted: 0, repeated: 0, graduated: 0 };
  const flows = new Map<string, number>();
  for (const m of p.moves) {
    counts[m.action]++;
    const to = m.to ? `${m.to.name} (${m.to.section_name})` : 'Alumni';
    const key = `${m.s.class_name} (${m.s.section_name}) → ${to}`;
    flows.set(key, (flows.get(key) ?? 0) + 1);
  }
  return {
    year: p.year.name,
    nextYear: p.next?.name ?? null,
    copiesStructure: p.copy,
    ...counts,
    flows: [...flows].map(([label, count]) => ({ label, count })),
    unresolved: p.unresolved,
  };
}
