/** os-s8: requisitions run on the approval engine (spec 4.3). One step: a requisitions:review holder. */
import { registerApprovalKind } from '../../platform/approvals/registry.js';
import { applyRequisitionDecision } from './application/requisition-ops.js';

registerApprovalKind({
  kind: 'requisition',
  title: 'Requisition',
  defaultPolicy: { steps: [{ permission: 'requisitions:review' }] },
  onApproved: ({ tx, actor, request }) =>
    applyRequisitionDecision(tx, actor, request.subjectId, 'approved'),
  onRejected: ({ tx, actor, request, note }) =>
    applyRequisitionDecision(tx, actor, request.subjectId, 'rejected', note),
});
