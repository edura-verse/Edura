import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';
import {
  type ApprovalActor,
  approvalStatusOf,
  decideApproval,
  requestApproval,
} from '../../../platform/approvals/engine.js'; // os-s8: requisitions run on the approval engine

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
      /** os-s8: what is asked for, line by line (a catalog item, or free text). */
      lines?: { description: string; qty: number; estUnitCostMinor?: number; itemId?: string }[];
    },
  ) {
    return this.tenant(a, async (tx) => {
      const lines = input.lines ?? [];
      // With lines, the totals come from them (unless the person typed an estimate themselves).
      const quantity = lines.length ? lines.reduce((n, l) => n + l.qty, 0) : input.quantity;
      const lineCost = lines.reduce((n, l) => n + l.qty * (l.estUnitCostMinor ?? 0), 0);
      const estimate =
        input.estimatedCostMinor ??
        (lines.some((l) => l.estUnitCostMinor !== undefined) ? lineCost : undefined);
      if (estimate !== undefined && estimate > 2_000_000_000)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'estimatedCostMinor', message: 'Too large' },
        ]);
      const r = await tx.execute<{ id: string; campus: string }>(sql`
        insert into requisitions (institution_id, title, category, description, quantity, estimated_cost_minor, document_ref, status, requester_user_id)
        values (${a.institutionId}, ${input.title}, ${input.category}, ${input.description ?? null}, ${quantity}, ${estimate ?? null}, ${input.documentRef ?? null},
          ${input.submit ? 'submitted' : 'draft'}, ${a.userId}) returning id, campus_id as campus`);
      const id = r.rows[0]?.id as string;
      const campusId = r.rows[0]?.campus as string;
      let pos = 0;
      for (const l of lines) {
        await tx.execute(sql`insert into requisition_lines (institution_id, requisition_id, item_id, description, qty, est_unit_cost_minor, position)
          values (${a.institutionId}, ${id}, ${l.itemId ?? null}, ${l.description}, ${l.qty}, ${l.estUnitCostMinor ?? null}, ${pos++})`);
      }
      await this.audit(
        tx,
        a,
        input.submit ? 'requisition.submitted' : 'requisition.created',
        'requisition',
        id,
      );
      if (input.submit) {
        await requestApproval(tx, a, {
          kind: 'requisition',
          subjectId: id,
          summary: input.title,
          amountMinor: estimate,
          campusId,
        });
        await this.tellReviewers(tx, a, input.title);
      }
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
        await tx.execute<{
          status: Status;
          requester: string;
          title: string;
          est: number | null;
          campus: string;
        }>(
          sql`select status, requester_user_id as requester, title, estimated_cost_minor as est, campus_id as campus from requisitions where id = ${id} for update`,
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
      if (rule.to === 'submitted') {
        await requestApproval(tx, a, {
          kind: 'requisition',
          subjectId: id,
          summary: r.title,
          amountMinor: r.est ?? undefined,
          campusId: r.campus,
        });
        await this.tellReviewers(tx, a, r.title);
      }
    });
  }

  submit(a: Actor, id: string) {
    return this.step(a, id, { from: ['draft'], to: 'submitted', who: 'requester' });
  }
  startReview(a: Actor, id: string) {
    return this.step(a, id, { from: ['submitted'], to: 'under_review', who: 'reviewer' });
  }
  approve(a: ApprovalActor, id: string) {
    return this.decide(a, id, 'approve');
  }
  reject(a: ApprovalActor, id: string, reason: string) {
    return this.decide(a, id, 'reject', reason);
  }

  /** An approver's decision, made through the approval engine (the same one the Approvals page uses). */
  private decide(a: ApprovalActor, id: string, decision: 'approve' | 'reject', reason?: string) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ status: Status; requester: string; title: string }>(
          sql`select status, requester_user_id as requester, title from requisitions where id = ${id} for update`,
        )
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      if (r.requester === a.userId) throw new AppError('AUTHZ_PERMISSION_DENIED');
      if (r.status !== 'submitted' && r.status !== 'under_review')
        throw new AppError('REQUISITION_INVALID_TRANSITION');
      const open = (await approvalStatusOf(tx, 'requisition', [id])).get(id);
      if (open?.status !== 'pending') throw new AppError('REQUISITION_INVALID_TRANSITION');
      await decideApproval(tx, a, open.id, { action: decision, note: reason });
    });
  }

  fulfil(a: Actor, id: string) {
    return this.step(a, id, { from: ['approved'], to: 'fulfilled', who: 'reviewer' });
  }

  /** One requisition with its lines and the purchase orders made from it. */
  detail(s: ReqScope, id: string) {
    return this.tenant(s, async (tx) => {
      const [r] = (
        await tx.execute<{
          id: string;
          title: string;
          category: string;
          description: string | null;
          quantity: number;
          est: number | null;
          status: Status;
          requester_id: string;
          requester: string;
          reason: string | null;
        }>(sql`select r.id, r.title, r.category, r.description, r.quantity, r.estimated_cost_minor as est, r.status,
            r.requester_user_id as requester_id, u.display_name as requester, r.rejection_reason as reason
          from requisitions r join users u on u.id = r.requester_user_id where r.id = ${id}`)
      ).rows;
      if (!r || (!s.reviewer && r.requester_id !== s.userId))
        throw new AppError('RESOURCE_NOT_FOUND');
      const lines = (
        await tx.execute<{
          id: string;
          item_id: string | null;
          item: string | null;
          description: string;
          qty: number;
          cost: number | null;
        }>(sql`
          select l.id, l.item_id, i.name as item, l.description, l.qty, l.est_unit_cost_minor as cost
          from requisition_lines l left join inventory_items i on i.id = l.item_id
          where l.requisition_id = ${id} order by l.position`)
      ).rows;
      const orders = (
        await tx.execute<{ id: string; po_no: string; status: string }>(
          sql`select id, po_no, status from purchase_orders where requisition_id = ${id} order by created_at`,
        )
      ).rows;
      return {
        id: r.id,
        title: r.title,
        category: r.category,
        description: r.description,
        quantity: r.quantity,
        estimatedCostMinor: r.est,
        status: r.status,
        requester: r.requester,
        requesterUserId: r.requester_id,
        rejectionReason: r.reason,
        lines: lines.map((l) => ({
          id: l.id,
          itemId: l.item_id,
          item: l.item,
          description: l.description,
          qty: l.qty,
          estUnitCostMinor: l.cost,
        })),
        purchaseOrders: orders.map((o) => ({ id: o.id, poNo: o.po_no, status: o.status })),
      };
    });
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
