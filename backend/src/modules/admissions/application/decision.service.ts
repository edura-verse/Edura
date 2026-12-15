import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { isApprovalRequired, requestApproval } from '../../../platform/approvals/engine.js';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { ADMISSION_DECISION_KIND } from './approval-kind.js';
import { firstOfKind } from './desk.js';
import { addActivity, assertOpen, loadEnquiry } from './enquiry-core.js';

export type Decision = 'approve' | 'reject';

/**
 * Moves the enquiry to its approved / not-offered stage and clears any proposal. Used directly (no
 * approval needed) and by the approval handlers, always inside the caller's transaction so the
 * enquiry can never be half-decided.
 */
export async function applyDecision(
  tx: Tx,
  institutionId: string,
  enquiryId: string,
  decision: Decision,
  by: string,
  note: string | null,
) {
  const e = await loadEnquiry(tx, enquiryId, true);
  if (e.merged_into || e.stage_kind === 'enrolled') return; // closed meanwhile: nothing to decide
  const to = await firstOfKind(tx, decision === 'approve' ? 'approved' : 'rejected');
  await tx.execute(sql`update enquiries set stage_id = ${to.id}, decision = ${decision === 'approve' ? 'approved' : 'rejected'},
    decision_note = ${note}, decided_by = ${by}, decided_at = now(), updated_at = now(),
    proposed_decision = null, proposed_reason = null, proposed_by = null where id = ${enquiryId}`);
  await addActivity(tx, { institutionId, campusId: e.campus_id }, enquiryId, by, {
    kind: 'decision',
    body: `${decision === 'approve' ? 'Approved' : 'Not offered a place'}${note ? `: ${note}` : ''}`,
    fromStageId: e.stage_id,
    toStageId: to.id,
  });
  await recordAudit(tx, {
    institutionId,
    actorUserId: by,
    action: decision === 'approve' ? 'admissions.enquiry_approved' : 'admissions.enquiry_rejected',
    entityType: 'enquiry',
    entityId: enquiryId,
  });
}

/** Approval kind handler: the approver said yes to the proposed decision. */
export async function onDecisionApproved(
  tx: Tx,
  p: { institutionId: string; subjectId: string; approverUserId: string },
) {
  const e = await loadEnquiry(tx, p.subjectId, true);
  if (!e.proposed_decision) return;
  await applyDecision(
    tx,
    p.institutionId,
    p.subjectId,
    e.proposed_decision as Decision,
    p.approverUserId,
    e.proposed_reason,
  );
}

/** The approver said no: the enquiry stays where it was and the proposal is cleared. */
export async function onDecisionRejected(
  tx: Tx,
  p: { institutionId: string; subjectId: string; approverUserId: string; reason: string },
) {
  const e = await loadEnquiry(tx, p.subjectId, true);
  if (!e.proposed_decision) return;
  await tx.execute(
    sql`update enquiries set proposed_decision = null, proposed_reason = null, proposed_by = null, updated_at = now() where id = ${p.subjectId}`,
  );
  await addActivity(
    tx,
    { institutionId: p.institutionId, campusId: e.campus_id },
    p.subjectId,
    p.approverUserId,
    {
      kind: 'decision',
      body: `The proposed decision (${e.proposed_decision}) was not approved: ${p.reason}`,
    },
  );
  await recordAudit(tx, {
    institutionId: p.institutionId,
    actorUserId: p.approverUserId,
    action: 'admissions.decision_not_approved',
    entityType: 'enquiry',
    entityId: p.subjectId,
  });
}

/** The request was cancelled (by the requester or an approver): the proposal is withdrawn, nothing is decided. */
export async function onDecisionCancelled(
  tx: Tx,
  p: { institutionId: string; subjectId: string; userId: string; reason?: string },
) {
  const e = await loadEnquiry(tx, p.subjectId, true);
  if (!e.proposed_decision) return;
  await tx.execute(
    sql`update enquiries set proposed_decision = null, proposed_reason = null, proposed_by = null, updated_at = now() where id = ${p.subjectId}`,
  );
  await addActivity(
    tx,
    { institutionId: p.institutionId, campusId: e.campus_id },
    p.subjectId,
    p.userId,
    {
      kind: 'decision',
      body: `The proposed decision (${e.proposed_decision}) was withdrawn${p.reason ? `: ${p.reason}` : ''}`,
    },
  );
  await recordAudit(tx, {
    institutionId: p.institutionId,
    actorUserId: p.userId,
    action: 'admissions.decision_withdrawn',
    entityType: 'enquiry',
    entityId: p.subjectId,
  });
}

@Injectable()
export class AdmissionDecisionService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** Approve or reject. With "decision approval" on, this only proposes: a second person decides. */
  decide(a: Actor, id: string, input: { decision: Decision; note?: string | null }) {
    const note = input.note?.trim() || null;
    if (input.decision === 'reject' && !note)
      throw new AppError('VALIDATION_FAILED', [{ path: 'note', message: 'give a reason' }]);
    return this.tenant(a, async (tx) => {
      const e = await loadEnquiry(tx, id, true);
      assertOpen(e);
      if (e.proposed_decision) throw new AppError('ADMISSIONS_DECISION_PENDING');
      if (e.stage_kind !== 'open')
        throw new AppError('VALIDATION_FAILED', [
          { path: 'decision', message: 'move the enquiry back to an open stage to decide again' },
        ]);
      const [s] = (
        await tx.execute<{ decision_approval: boolean }>(
          sql`select decision_approval from admission_settings`,
        )
      ).rows;
      // Off in Admission Settings, or switched off for this kind on the Approval Rules page: decide at once.
      if (!s?.decision_approval || !(await isApprovalRequired(tx, ADMISSION_DECISION_KIND))) {
        await applyDecision(tx, a.institutionId, id, input.decision, a.userId, note);
        return { status: 'decided' as const, decision: input.decision };
      }
      await tx.execute(
        sql`update enquiries set proposed_decision = ${input.decision}, proposed_reason = ${note}, proposed_by = ${a.userId}, updated_at = now() where id = ${id}`,
      );
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: e.campus_id },
        id,
        a.userId,
        {
          kind: 'decision',
          body: `Proposed to ${input.decision === 'approve' ? 'approve' : 'reject'}${note ? `: ${note}` : ''}; waiting for approval`,
        },
      );
      await requestApproval(tx, a, {
        kind: ADMISSION_DECISION_KIND,
        subjectId: id,
        campusId: e.campus_id,
        summary: `${input.decision === 'approve' ? 'Admit' : 'Decline'} ${e.child_name}${e.desired_class ? ` (${e.desired_class})` : ''}`,
      });
      await this.audit(tx, a, 'admissions.decision_proposed', 'enquiry', id, {
        decision: input.decision,
      });
      return { status: 'pending_approval' as const, decision: input.decision };
    });
  }
}
