import { sql } from 'drizzle-orm';
import { registerApprovalKind } from '../../platform/approvals/registry.js';
import { cancelPendingIn, decideLeaveIn } from './application/leave.service.js';

// os-s3: leave goes through the approvals engine. The engine decides WHO may decide (leave:approve at the
// applicant's campus, delegation, escalation); these hooks apply the outcome in the same transaction.
registerApprovalKind({
  kind: 'leave',
  title: 'Leave',
  defaultPolicy: { steps: [{ permission: 'leave:approve' }], escalateAfterDays: 3 },
  onApproved: async ({ tx, actor, request, note }) => {
    await decideLeaveIn(tx, actor, request.subjectId, 'approve', note);
  },
  onRejected: async ({ tx, actor, request, note }) => {
    await decideLeaveIn(tx, actor, request.subjectId, 'reject', note);
  },
  onCancelled: async ({ tx, actor, request }) => {
    await cancelPendingIn(tx, actor, request.subjectId);
  },
  summarize: async ({ tx, request }) => {
    const [x] = (
      await tx.execute<{
        type: string;
        from: string;
        to: string;
        days: number;
        reason: string | null;
      }>(sql`
        select t.name as type, a.from_date::text as "from", a.to_date::text as "to", a.days::float8 as days, a.reason
        from leave_applications a join leave_types t on t.id = a.leave_type_id where a.id = ${request.subjectId}`)
    ).rows;
    if (!x) return undefined;
    return {
      details: [
        { label: 'Leave type', value: x.type },
        { label: 'Dates', value: x.from === x.to ? x.from : `${x.from} to ${x.to}` },
        { label: 'Days', value: String(x.days) },
        ...(x.reason ? [{ label: 'Reason', value: x.reason }] : []),
      ],
      link: '/hr/leave',
    };
  },
});
