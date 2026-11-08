import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { promotions } from '../infrastructure/schema.js';
import { enrolInTx } from './academics.service.js';

export interface Decision {
  studentUserId: string;
  action: 'promoted' | 'repeated' | 'transferred' | 'left';
  toClassId?: string;
  note?: string;
}

@Injectable()
export class PromotionsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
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
      }>(sql`
        select e.student_user_id as user_id, u.display_name as name, e.roll_no,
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
}
