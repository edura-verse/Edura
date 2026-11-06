import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';

export interface ReqScope extends Actor {
  /** Reviewers (requisitions:review) see every submitted request; everyone else only their own. */
  reviewer: boolean;
}

type Status = 'draft' | 'submitted' | 'under_review' | 'approved' | 'rejected' | 'fulfilled';

@Injectable()
export class RequisitionsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(s: ReqScope) {
    return this.tenant(s, async (tx) =>
      (
        await tx.execute<{
          id: string;
          title: string;
          category: string;
          quantity: number;
          est: number | null;
          status: Status;
          requester: string;
          requester_id: string;
          reviewer: string | null;
          reason: string | null;
          at: string;
        }>(sql`
          select r.id, r.title, r.category, r.quantity, r.estimated_cost_minor as est, r.status, u.display_name as requester, r.requester_user_id as requester_id,
            rv.display_name as reviewer, r.rejection_reason as reason, r.updated_at::text as at
          from requisitions r join users u on u.id = r.requester_user_id left join users rv on rv.id = r.reviewer_user_id
          ${s.reviewer ? sql`where r.status <> 'draft' or r.requester_user_id = ${s.userId}` : sql`where r.requester_user_id = ${s.userId}`}
          order by r.updated_at desc limit 300`)
      ).rows.map((x) => ({
        id: x.id,
        title: x.title,
        category: x.category,
        quantity: x.quantity,
        estimatedCostMinor: x.est,
        status: x.status,
        requester: x.requester,
        requesterUserId: x.requester_id,
        reviewer: x.reviewer,
        rejectionReason: x.reason,
        updatedAt: x.at,
      })),
    );
  }

  create(
    a: Actor,
    input: {
      title: string;
      category: string;
      description?: string;
      quantity: number;
      estimatedCostMinor?: number;
      documentRef?: string;
      submit?: boolean;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
        insert into requisitions (institution_id, title, category, description, quantity, estimated_cost_minor, document_ref, status, requester_user_id)
        values (${a.institutionId}, ${input.title}, ${input.category}, ${input.description ?? null}, ${input.quantity}, ${input.estimatedCostMinor ?? null}, ${input.documentRef ?? null},
          ${input.submit ? 'submitted' : 'draft'}, ${a.userId}) returning id`);
      const id = r.rows[0]?.id as string;
      await this.audit(
        tx,
        a,
        input.submit ? 'requisition.submitted' : 'requisition.created',
        'requisition',
        id,
      );
      if (input.submit) await this.tellReviewers(tx, a, input.title);
      return { id };
    });
  }

  private async tellReviewers(tx: Tx, a: Actor, title: string) {
    const r = await tx.execute<{ u: string }>(sql`
      select distinct m.user_id as u from memberships m join membership_roles mr on mr.membership_id = m.id
      join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
      where m.status = 'active' and rp.permission_key = 'requisitions:review' and m.user_id <> ${a.userId}`);
    await notifyUsers(
      tx,
      a.institutionId,
      r.rows.map((x) => x.u),
      {
        kind: 'announcement',
        title: 'New requisition to review',
        body: title,
        link: '/requisitions',
      },
    );
  }

  /** One guarded step of the workflow. The row is locked so two reviewers cannot both act. */
  private async step(
    a: Actor,
    id: string,
    rule: { from: Status[]; to: Status; who: 'requester' | 'reviewer'; reason?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ status: Status; requester: string; title: string }>(
          sql`select status, requester_user_id as requester, title from requisitions where id = ${id} for update`,
        )
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      if (rule.who === 'requester' && r.requester !== a.userId)
        throw new AppError('RESOURCE_NOT_FOUND');
      // Nobody approves, rejects or fulfils their own request.
      if (rule.who === 'reviewer' && r.requester === a.userId && rule.to !== 'under_review')
        throw new AppError('AUTHZ_PERMISSION_DENIED');
      if (!rule.from.includes(r.status)) throw new AppError('REQUISITION_INVALID_TRANSITION');
      await tx.execute(sql`update requisitions set status = ${rule.to}, updated_at = now(),
        reviewer_user_id = ${rule.who === 'reviewer' ? a.userId : null}, rejection_reason = ${rule.reason ?? null} where id = ${id}`);
      await this.audit(tx, a, `requisition.${rule.to}`, 'requisition', id, {
        from: r.status,
        ...(rule.reason ? { reason: rule.reason } : {}),
      });
      await notifyUsers(tx, a.institutionId, [r.requester], {
        kind: 'announcement',
        title: `Requisition ${rule.to.replace('_', ' ')}`,
        body: `${r.title}${rule.reason ? `: ${rule.reason}` : ''}`,
        link: '/requisitions',
      });
      if (rule.to === 'submitted') await this.tellReviewers(tx, a, r.title);
    });
  }

  submit(a: Actor, id: string) {
    return this.step(a, id, { from: ['draft'], to: 'submitted', who: 'requester' });
  }
  startReview(a: Actor, id: string) {
    return this.step(a, id, { from: ['submitted'], to: 'under_review', who: 'reviewer' });
  }
  approve(a: Actor, id: string) {
    return this.step(a, id, {
      from: ['submitted', 'under_review'],
      to: 'approved',
      who: 'reviewer',
    });
  }
  reject(a: Actor, id: string, reason: string) {
    return this.step(a, id, {
      from: ['submitted', 'under_review'],
      to: 'rejected',
      who: 'reviewer',
      reason,
    });
  }
  fulfil(a: Actor, id: string) {
    return this.step(a, id, { from: ['approved'], to: 'fulfilled', who: 'reviewer' });
  }

  /** Every status change, from the audit trail. Visible to the requester and to reviewers. */
  history(s: ReqScope, id: string) {
    return this.tenant(s, async (tx) => {
      const [r] = (
        await tx.execute<{ requester: string }>(
          sql`select requester_user_id as requester from requisitions where id = ${id}`,
        )
      ).rows;
      if (!r || (!s.reviewer && r.requester !== s.userId)) throw new AppError('RESOURCE_NOT_FOUND');
      return (
        await tx.execute<{
          action: string;
          by: string | null;
          at: string;
          meta: Record<string, unknown> | null;
        }>(sql`
          select l.action, u.display_name as by, l.at::text, l.meta from audit_log l left join users u on u.id = l.actor_user_id
          where l.entity_type = 'requisition' and l.entity_id = ${id} order by l.at`)
      ).rows;
    });
  }
}
