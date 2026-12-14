/**
 * os-s8: the inventory module's view of Stage 1's approval engine (platform/approvals). Kinds are
 * registered in register.ts files; this file only adds the two lookups the module needs because
 * the engine speaks in request ids and the module speaks in subject ids.
 */
import {
  type ApprovalActor,
  approvalStatusOf,
  cancelApproval,
} from '../../../platform/approvals/engine.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';

export type { ApprovalActor };

/** The request still waiting for a decision on this subject, if any. */
export async function openRequestOf(tx: Tx, kind: string, subjectId: string) {
  const r = (await approvalStatusOf(tx, kind, [subjectId])).get(subjectId);
  return r?.status === 'pending' ? r : undefined;
}

/** Withdraws the open request of a subject (the kind's onCancelled hook runs in this transaction). */
export async function cancelOpenRequest(
  tx: Tx,
  actor: ApprovalActor,
  kind: string,
  subjectId: string,
  reason?: string,
) {
  const r = await openRequestOf(tx, kind, subjectId);
  if (!r) throw new AppError('APPROVAL_NOT_PENDING');
  await cancelApproval(tx, actor, r.id, reason);
}
