import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope, roleApplies, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';

export interface IncScope extends Actor {
  /** incidents:manage sees everything. Reporters and assigned reviewers see only their own. */
  manager: boolean;
}

@Injectable()
export class IncidentsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  private visible(s: IncScope) {
    return s.manager
      ? sql`true`
      : sql`(i.reporter_user_id = ${s.userId} or i.reviewer_user_id = ${s.userId})`;
  }

  list(s: IncScope) {
    return this.tenant(s, async (tx) =>
      (
        await tx.execute<{
          id: string;
          category: string;
          severity: string;
          status: string;
          description: string;
          occurred_at: string;
          subject: string | null;
          reporter: string;
          reviewer: string | null;
        }>(sql`
          select i.id, i.category, i.severity, i.status, i.description, i.occurred_at::text, su.display_name as subject, ru.display_name as reporter, rv.display_name as reviewer
          from incidents i join users ru on ru.id = i.reporter_user_id left join users su on su.id = i.subject_user_id left join users rv on rv.id = i.reviewer_user_id
          where ${this.visible(s)} order by i.occurred_at desc limit 300`)
      ).rows.map((x) => ({
        id: x.id,
        category: x.category,
        severity: x.severity,
        status: x.status,
        description: x.description,
        occurredAt: x.occurred_at,
        subject: x.subject,
        reporter: x.reporter,
        reviewer: x.reviewer,
      })),
    );
  }

  create(
    a: Actor,
    input: {
      category: string;
      severity: string;
      subjectUserId?: string;
      description: string;
      occurredAt: string;
      involved?: string;
      evidenceRef?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
        insert into incidents (institution_id, category, severity, subject_user_id, description, occurred_at, involved, evidence_ref, reporter_user_id)
        values (${a.institutionId}, ${input.category}, ${input.severity}, ${input.subjectUserId ?? null}, ${input.description}, ${input.occurredAt}::timestamptz, ${input.involved ?? null}, ${input.evidenceRef ?? null}, ${a.userId}) returning id`);
      const id = r.rows[0]?.id as string;
      await this.audit(tx, a, 'incident.reported', 'incident', id, { severity: input.severity });
      return { id };
    });
  }

  private async load(tx: Tx, s: IncScope, id: string) {
    const [i] = (
      await tx.execute<{ id: string; status: string; reviewer: string | null }>(
        sql`select i.id, i.status, i.reviewer_user_id as reviewer from incidents i where i.id = ${id} and ${this.visible(s)}`,
      )
    ).rows;
    if (!i) throw new AppError('RESOURCE_NOT_FOUND'); // someone else's sensitive record is reported as missing
    return i;
  }

  detail(s: IncScope, id: string) {
    return this.tenant(s, async (tx) => {
      await this.load(tx, s, id);
      const [x] = (
        await tx.execute<{
          id: string;
          category: string;
          severity: string;
          status: string;
          description: string;
          occurred_at: string;
          subject: string | null;
          reporter: string;
          reviewer: string | null;
          involved: string | null;
          evidence_ref: string | null;
          resolution: string | null;
        }>(sql`
        select i.id, i.category, i.severity, i.status, i.description, i.occurred_at::text, su.display_name as subject, ru.display_name as reporter, rv.display_name as reviewer, i.involved, i.evidence_ref, i.resolution
        from incidents i join users ru on ru.id = i.reporter_user_id left join users su on su.id = i.subject_user_id left join users rv on rv.id = i.reviewer_user_id where i.id = ${id}`)
      ).rows;
      const history = (
        await tx.execute<{ action: string; by: string | null; at: string; meta: unknown }>(sql`
        select l.action, u.display_name as by, l.at::text, l.meta from audit_log l left join users u on u.id = l.actor_user_id where l.entity_type = 'incident' and l.entity_id = ${id} order by l.at`)
      ).rows;
      return { ...x, occurredAt: x?.occurred_at, evidenceRef: x?.evidence_ref, history };
    });
  }

  /** Managers assign the reviewer; the reviewer or a manager moves the investigation along. */
  assign(s: IncScope, id: string, reviewerUserId: string) {
    return this.tenant(s, async (tx) => {
      await this.load(tx, s, id);
      const ok =
        await tx.execute(sql`select 1 from memberships m join membership_roles mr on mr.membership_id = m.id and ${roleApplies('mr')} join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        where m.user_id = ${reviewerUserId} and m.status = 'active' and r.key not in ('student', 'guardian') and ${memberInScope('m')}`);
      if (!ok.rows.length)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'reviewerUserId', message: 'must be a staff member' },
        ]);
      await tx.execute(
        sql`update incidents set reviewer_user_id = ${reviewerUserId}, status = case when status = 'open' then 'investigating' else status end where id = ${id}`,
      );
      await this.audit(tx, s, 'incident.assigned', 'incident', id, { reviewerUserId });
    });
  }

  update(s: IncScope, id: string, input: { status: string; resolution?: string }) {
    return this.tenant(s, async (tx) => {
      const i = await this.load(tx, s, id);
      // Reporters can read their own report but only reviewers and managers change its status.
      if (!s.manager && i.reviewer !== s.userId) throw new AppError('AUTHZ_PERMISSION_DENIED');
      if (['resolved', 'closed'].includes(input.status) && !input.resolution)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'resolution', message: 'describe how it was resolved' },
        ]);
      await tx.execute(
        sql`update incidents set status = ${input.status}, resolution = coalesce(${input.resolution ?? null}, resolution) where id = ${id}`,
      );
      await this.audit(tx, s, 'incident.status', 'incident', id, {
        from: i.status,
        to: input.status,
      });
    });
  }

  people(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{ id: string; name: string; kind: string }>(sql`
          select distinct m.user_id as id, u.display_name as name, case when r.key = 'student' then 'student' when r.key = 'guardian' then 'guardian' else 'staff' end as kind
          from memberships m join users u on u.id = m.user_id join membership_roles mr on mr.membership_id = m.id and ${roleApplies('mr')}
          join roles r on r.id = mr.role_id and r.institution_id = m.institution_id where ${memberInScope('m')} order by 2`)
        ).rows,
    );
  }
}
