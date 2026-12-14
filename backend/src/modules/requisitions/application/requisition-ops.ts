import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers } from '../../communications/application/notify.js';

/**
 * The approval engine decided a requisition (os-s8: requisitions moved onto it). Runs in the
 * decision's own transaction, so the request can never be half-approved. The hook re-checks what
 * the old endpoints checked, because the engine calls it from the Approvals page too.
 */
export async function applyRequisitionDecision(
  tx: Tx,
  a: Actor,
  id: string,
  to: 'approved' | 'rejected',
  reason?: string,
) {
  const [r] = (
    await tx.execute<{ status: string; requester: string; title: string; campus: string }>(sql`
      select status, requester_user_id as requester, title, campus_id as campus
      from requisitions where id = ${id} for update`)
  ).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  // Nobody approves or rejects their own request.
  if (r.requester === a.userId) throw new AppError('AUTHZ_PERMISSION_DENIED');
  if (r.status !== 'submitted' && r.status !== 'under_review')
    throw new AppError('REQUISITION_INVALID_TRANSITION');
  await tx.execute(sql`update requisitions set status = ${to}, updated_at = now(),
    reviewer_user_id = ${a.userId}, rejection_reason = ${to === 'rejected' ? (reason ?? null) : null}
    where id = ${id}`);
  await recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action: `requisition.${to}`,
    entityType: 'requisition',
    entityId: id,
    meta: { from: r.status, ...(reason && to === 'rejected' ? { reason } : {}) },
  });
  await notifyUsers(tx, a.institutionId, [r.requester], {
    kind: 'announcement',
    title: `Requisition ${to}`,
    body: `${r.title}${to === 'rejected' && reason ? `: ${reason}` : ''}`,
    link: '/requisitions',
    campusId: r.campus,
  });
}
