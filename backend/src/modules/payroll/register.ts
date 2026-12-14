import { sql } from 'drizzle-orm';
import { registerApprovalKind } from '../../platform/approvals/registry.js';
import {
  loanChangeApproved,
  loanChangeRejected,
  runApproved,
  runRejected,
} from './application/approval-hooks.js';
import { pkr } from './domain/money.js';

// os-s4: payroll's approval kinds. Loaded by loadRegistrations() in the API and the worker.

registerApprovalKind({
  kind: 'payroll_run',
  title: 'Payroll run',
  defaultPolicy: { steps: [{ permission: 'payroll:approve' }], escalateAfterDays: 2 },
  onApproved: ({ tx, actor, request }) =>
    runApproved(tx, actor.institutionId, request.subjectId, actor.userId),
  onRejected: ({ tx, actor, request, note }) =>
    runRejected(tx, actor.institutionId, request.subjectId, actor.userId, note ?? 'Sent back'),
  // The requester cancelling takes the run back to draft, like a rejection.
  onCancelled: ({ tx, actor, request, note }) =>
    runRejected(
      tx,
      actor.institutionId,
      request.subjectId,
      actor.userId,
      note ?? 'Cancelled by the requester',
    ),
  summarize: async ({ tx, request }) => {
    const [r] = (
      await tx.execute<{
        gross: string;
        deductions: string;
        net: string;
        tax: string;
        staff: number;
      }>(
        sql`select gross_minor::text as gross, deductions_minor::text as deductions, net_minor::text as net,
          tax_minor::text as tax, staff_count as staff from payroll_runs where id = ${request.subjectId}`,
      )
    ).rows;
    return {
      link: `/payroll/runs/${request.subjectId}`,
      details: r
        ? [
            { label: 'Staff', value: String(r.staff) },
            { label: 'Gross pay', value: pkr(Number(r.gross)) },
            { label: 'Deductions', value: pkr(Number(r.deductions)) },
            { label: 'Net pay', value: pkr(Number(r.net)) },
            { label: 'Income tax withheld', value: pkr(Number(r.tax)) },
          ]
        : undefined,
    };
  },
});

registerApprovalKind({
  kind: 'payroll_loan_change',
  title: 'Staff loan change',
  defaultPolicy: { steps: [{ permission: 'payroll:approve' }], escalateAfterDays: 3 },
  onApproved: ({ tx, actor, request }) =>
    loanChangeApproved(tx, actor.institutionId, request.subjectId, actor.userId),
  onRejected: ({ tx, actor, request, note }) =>
    loanChangeRejected(
      tx,
      actor.institutionId,
      request.subjectId,
      actor.userId,
      note ?? 'Declined',
    ),
  onCancelled: ({ tx, actor, request, note }) =>
    loanChangeRejected(
      tx,
      actor.institutionId,
      request.subjectId,
      actor.userId,
      note ?? 'Cancelled by the requester',
    ),
  summarize: async ({ tx, request }) => {
    const [r] = (
      await tx.execute<{ loan_id: string }>(
        sql`select loan_id from staff_loan_events where id = ${request.subjectId}`,
      )
    ).rows;
    return r ? { link: `/payroll/loans/${r.loan_id}` } : undefined;
  },
});
