import { sql } from 'drizzle-orm';
import { registerApprovalKind } from '../../platform/approvals/registry.js';
import { ADMISSION_DECISION_KIND } from './application/approval-kind.js';
import {
  onDecisionApproved,
  onDecisionCancelled,
  onDecisionRejected,
} from './application/decision.service.js';

// os-s5: "Admission decision" (approve or reject an enquiry), asked for when Admission Settings has
// "Decisions need approval" on. Every hook runs inside the engine's own transaction.
registerApprovalKind({
  kind: ADMISSION_DECISION_KIND,
  title: 'Admission decision',
  defaultPolicy: { steps: [{ permission: 'admissions:manage' }], escalateAfterDays: 3 },
  onApproved: ({ tx, actor, request }) =>
    onDecisionApproved(tx, {
      institutionId: actor.institutionId,
      subjectId: request.subjectId,
      approverUserId: actor.userId,
    }),
  onRejected: ({ tx, actor, request, note }) =>
    onDecisionRejected(tx, {
      institutionId: actor.institutionId,
      subjectId: request.subjectId,
      approverUserId: actor.userId,
      reason: note ?? 'No reason given',
    }),
  onCancelled: ({ tx, actor, request, note }) =>
    onDecisionCancelled(tx, {
      institutionId: actor.institutionId,
      subjectId: request.subjectId,
      userId: actor.userId,
      reason: note,
    }),
  summarize: async ({ tx, request }) => {
    const [e] = (
      await tx.execute<{
        child_name: string;
        desired_class: string | null;
        proposed_decision: string | null;
        proposed_reason: string | null;
      }>(
        sql`select child_name, desired_class, proposed_decision, proposed_reason from enquiries where id = ${request.subjectId}`,
      )
    ).rows;
    if (!e) return undefined;
    return {
      link: `/admissions/enquiries/${request.subjectId}`,
      details: [
        { label: 'Child', value: e.child_name },
        ...(e.desired_class ? [{ label: 'Class wanted', value: e.desired_class }] : []),
        {
          label: 'Proposed',
          value: e.proposed_decision === 'reject' ? 'Not offered a place' : 'Offer a place',
        },
        ...(e.proposed_reason ? [{ label: 'Reason given', value: e.proposed_reason }] : []),
      ],
    };
  },
});
