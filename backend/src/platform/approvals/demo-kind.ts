import { recordAudit } from '../audit/audit.js';
import {
  type ApprovalHookContext,
  type ApprovalKindDef,
  registerApprovalKind,
} from './registry.js';

/**
 * The `demo` approval kind: a two-step request that exists only to exercise the engine. It is
 * registered ONLY under NODE_ENV=test, or on a developer machine with EDURA_DEMO_APPROVALS=on (the
 * tools/e2e stack); the process refuses to start with that flag in production (see register.ts).
 *
 * Hooks leave an audit row, and a summary containing FAIL_ON_APPROVE / FAIL_ON_REJECT makes the
 * hook throw so tests can prove a failing handler rolls the whole decision back.
 */
export const demoEvents: {
  event: 'approved' | 'rejected' | 'cancelled';
  requestId: string;
  note?: string;
}[] = [];

const DEMO_ACTION = {
  approved: 'demo.approved',
  rejected: 'demo.rejected',
  cancelled: 'demo.cancelled',
} as const;

const hook = (event: 'approved' | 'rejected' | 'cancelled') => async (c: ApprovalHookContext) => {
  if (c.request.summary.includes(`FAIL_ON_${event === 'approved' ? 'APPROVE' : 'REJECT'}`))
    throw new Error(`demo ${event} hook failed on purpose`);
  demoEvents.push({ event, requestId: c.request.id, note: c.note });
  await recordAudit(c.tx, {
    institutionId: c.actor.institutionId,
    actorUserId: c.actor.userId,
    action: DEMO_ACTION[event],
    entityType: 'approval_request',
    entityId: c.request.id,
  });
};

export const DEMO_KIND: ApprovalKindDef = {
  kind: 'demo',
  title: 'Demo request',
  defaultPolicy: {
    steps: [
      { permission: 'finance:manage' },
      { permission: 'approvals:manage', minAmountMinor: 5_000_00 },
    ],
    escalateAfterDays: 1,
  },
  onApproved: hook('approved'),
  onRejected: hook('rejected'),
  onCancelled: hook('cancelled'),
  summarize: async ({ request }) => ({
    details: [{ label: 'Subject', value: request.subjectId }],
    link: '/approvals',
  }),
};

export const registerDemoKind = () => registerApprovalKind(DEMO_KIND);
