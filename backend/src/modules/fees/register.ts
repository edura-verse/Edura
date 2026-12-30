import { registerApprovalKind } from '../../platform/approvals/registry.js';
import { approveConcession, rejectConcession } from './application/concessions.service.js';
import {
  approveFeeRequest,
  cancelFeeRequest,
  rejectFeeRequest,
} from './application/requests.service.js';

// One decision by finance. No amount is chosen for the school (QA R2): a school that saved its own
// rule before the Approval Rules page was removed keeps it.
const money = {
  steps: [{ permission: 'finance:manage' as const }],
  escalateAfterDays: 2,
};

const feeRequest = (kind: 'fee_refund' | 'fee_adjustment_high', title: string) =>
  registerApprovalKind({
    kind,
    title,
    defaultPolicy: money,
    // Same transaction as the decision: the refund or the reduction is written with it, or not at all.
    onApproved: ({ tx, actor, request }) => approveFeeRequest(tx, actor, request.subjectId),
    onRejected: ({ tx, actor, request, note }) =>
      rejectFeeRequest(tx, actor, request.subjectId, note),
    onCancelled: ({ tx, actor, request }) => cancelFeeRequest(tx, actor, request.subjectId),
    summarize: async () => ({ link: '/finance/refunds' }),
  });

feeRequest('fee_refund', 'Fee refund');
feeRequest('fee_adjustment_high', 'Large fee reduction');

registerApprovalKind({
  kind: 'fee_concession',
  title: 'Concession or scholarship',
  defaultPolicy: { steps: [{ permission: 'finance:manage' }], escalateAfterDays: 3 },
  onApproved: ({ tx, actor, request }) => approveConcession(tx, actor, request.subjectId),
  onRejected: ({ tx, actor, request }) => rejectConcession(tx, actor, request.subjectId),
  onCancelled: ({ tx, actor, request }) => rejectConcession(tx, actor, request.subjectId),
  summarize: async () => ({ link: '/finance/concessions' }),
});
