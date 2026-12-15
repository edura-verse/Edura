/**
 * os-s8: the approval kinds the inventory module owns. `requisition` is registered by the requisitions
 * module (its own register.ts), because the engine moves that existing flow, not a new one.
 */
import { registerApprovalKind } from '../../platform/approvals/registry.js';
import { registerJobHandler } from '../../platform/jobs/registry.js';
import { runLowStockAlert } from './application/alerts.js';
import { applyPoApproved, applyPoRejected, setPoStatus } from './application/purchasing-ops.js';
import {
  applyWriteOffApproved,
  applyWriteOffRejected,
  cancelWriteOff,
} from './application/write-offs.js';

registerApprovalKind({
  kind: 'purchase_order',
  title: 'Purchase order',
  defaultPolicy: { steps: [{ permission: 'inventory:manage' }] },
  onApproved: ({ tx, actor, request }) => applyPoApproved(tx, actor, request.subjectId),
  onRejected: ({ tx, actor, request, note }) => applyPoRejected(tx, actor, request.subjectId, note),
  onCancelled: ({ tx, request }) => setPoStatus(tx, request.subjectId, 'cancelled'),
});

registerApprovalKind({
  kind: 'stock_write_off',
  title: 'Stock write-off or asset disposal',
  defaultPolicy: { steps: [{ permission: 'inventory:manage' }] },
  onApproved: ({ tx, actor, request, note }) =>
    applyWriteOffApproved(tx, actor, request.subjectId, note),
  onRejected: ({ tx, actor, request, note }) =>
    applyWriteOffRejected(tx, actor, request.subjectId, note),
  onCancelled: ({ tx, actor, request }) => cancelWriteOff(tx, actor, request.subjectId),
});

// Once a day, for every institute: tell the stock managers about items at or below their reorder
// level. Safe to repeat (the day is claimed in inventory_settings.last_alert_on).
registerJobHandler(
  'inventory.low_stock_alert',
  async (ctx) => {
    await ctx.run((tx) => runLowStockAlert(tx, ctx.job.institutionId));
  },
  { title: 'Low-stock message to the stock managers', schedule: 'daily' },
);
