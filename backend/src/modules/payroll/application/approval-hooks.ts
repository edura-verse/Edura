import { type SQL, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { addMonths } from '../domain/period.js';

// os-s4: what happens when the approvals engine decides a payroll request. Each function runs in the
// SAME transaction as the decision (Stage 1 contract): a throw saves nothing. They are plain
// functions of `tx` so `register.ts` can hand them to the engine without the Nest container.

const ids = (list: string[]): SQL =>
  sql.join(
    list.map((i) => sql`${i}`),
    sql`, `,
  );

async function lockRun(tx: Tx, runId: string) {
  const [r] = (
    await tx.execute<{ status: string; period: string; net_minor: string; staff_count: number }>(
      sql`select status, period, net_minor::text, staff_count from payroll_runs where id = ${runId} for update`,
    )
  ).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  return r;
}

/** The run locks and the loan installments it took are marked deducted, or nothing happens at all. */
export async function runApproved(
  tx: Tx,
  institutionId: string,
  runId: string,
  approverId: string,
) {
  const run = await lockRun(tx, runId);
  if (run.status !== 'submitted') throw new AppError('PAYROLL_RUN_INVALID_TRANSITION');
  const taken = (
    await tx.execute<{ installment: string }>(
      sql`select loan_installment_id as installment from payroll_lines where run_id = ${runId} and loan_installment_id is not null`,
    )
  ).rows.map((r) => r.installment);
  if (taken.length) {
    const done = await tx.execute<{ loan_id: string }>(sql`update staff_loan_installments
      set status = 'deducted', deducted_run_id = ${runId} where id in (${ids(taken)}) and status = 'scheduled' returning loan_id`);
    if (done.rows.length !== taken.length) throw new AppError('PAYROLL_STALE_RUN');
    const loanIds = [...new Set(done.rows.map((r) => r.loan_id))];
    await tx.execute(sql`update staff_loans l set status = 'settled' where l.id in (${ids(loanIds)}) and l.status = 'active'
      and not exists (select 1 from staff_loan_installments i where i.loan_id = l.id and i.status = 'scheduled')`);
  }
  await tx.execute(sql`update payroll_runs set status = 'approved', approved_at = now(), approved_by = ${approverId}, locked_at = now()
    where id = ${runId}`);
  await recordAudit(tx, {
    institutionId,
    actorUserId: approverId,
    action: 'payroll.run_approved',
    entityType: 'payroll_run',
    entityId: runId,
    meta: { period: run.period, netMinor: Number(run.net_minor), staff: run.staff_count },
  });
}

/** Back to draft with the reason, so it can be fixed and sent again (also when the requester cancels). */
export async function runRejected(
  tx: Tx,
  institutionId: string,
  runId: string,
  deciderId: string,
  reason: string,
) {
  const run = await lockRun(tx, runId);
  if (run.status !== 'submitted') throw new AppError('PAYROLL_RUN_INVALID_TRANSITION');
  await tx.execute(
    sql`update payroll_runs set status = 'draft', rejected_reason = ${reason}, approval_request_id = null where id = ${runId}`,
  );
  await recordAudit(tx, {
    institutionId,
    actorUserId: deciderId,
    action: 'payroll.run_rejected',
    entityType: 'payroll_run',
    entityId: runId,
    meta: { period: run.period, reason },
  });
}

/** A skipped month goes to the end; settling early deducts the rest in one month or records it paid back. */
export async function loanChangeApproved(
  tx: Tx,
  institutionId: string,
  eventId: string,
  approverId: string,
) {
  const [e] = (
    await tx.execute<{
      loan_id: string;
      campus_id: string;
      kind: 'skip' | 'settle';
      payload: Record<string, string>;
      status: string;
    }>(
      sql`select loan_id, campus_id, kind, payload, status from staff_loan_events where id = ${eventId} for update`,
    )
  ).rows;
  if (!e || e.status !== 'pending') throw new AppError('PAYROLL_LOAN_STATE');
  await tx.execute(sql`select 1 from staff_loans where id = ${e.loan_id} for update`);
  const [last] = (
    await tx.execute<{ seq: number; period: string }>(
      sql`select seq, period from staff_loan_installments where loan_id = ${e.loan_id} order by seq desc limit 1`,
    )
  ).rows;
  const add = (seq: number, period: string, amount: number) =>
    tx.execute(sql`insert into staff_loan_installments (institution_id, campus_id, loan_id, seq, period, amount_minor)
      values (${institutionId}, ${e.campus_id}, ${e.loan_id}, ${seq}, ${period}, ${amount})`);
  if (e.kind === 'skip') {
    const [i] = (
      await tx.execute<{ amount_minor: number }>(
        sql`update staff_loan_installments set status = 'skipped' where id = ${e.payload.installmentId} and loan_id = ${e.loan_id} and status = 'scheduled' returning amount_minor`,
      )
    ).rows;
    if (!i) throw new AppError('PAYROLL_LOAN_STATE');
    await add((last?.seq ?? 0) + 1, addMonths(last?.period as string, 1), i.amount_minor);
  } else {
    const rest = (
      await tx.execute<{ amount_minor: number }>(
        sql`update staff_loan_installments set status = 'settled' where loan_id = ${e.loan_id} and status = 'scheduled' returning amount_minor`,
      )
    ).rows.reduce((t, r) => t + r.amount_minor, 0);
    if (!rest) throw new AppError('PAYROLL_LOAN_STATE');
    if (e.payload.mode === 'deduct')
      await add((last?.seq ?? 0) + 1, e.payload.period as string, rest);
    else await tx.execute(sql`update staff_loans set status = 'settled' where id = ${e.loan_id}`);
  }
  await tx.execute(
    sql`update staff_loan_events set status = 'applied', decided_at = now() where id = ${eventId}`,
  );
  await recordAudit(tx, {
    institutionId,
    actorUserId: approverId,
    action: 'payroll.loan_change_applied',
    entityType: 'staff_loan',
    entityId: e.loan_id,
    meta: { kind: e.kind },
  });
}

export async function loanChangeRejected(
  tx: Tx,
  institutionId: string,
  eventId: string,
  deciderId: string,
  note: string,
) {
  const [e] = (
    await tx.execute<{ loan_id: string; status: string }>(
      sql`select loan_id, status from staff_loan_events where id = ${eventId} for update`,
    )
  ).rows;
  if (!e || e.status !== 'pending') throw new AppError('PAYROLL_LOAN_STATE');
  await tx.execute(
    sql`update staff_loan_events set status = 'rejected', decided_note = ${note}, decided_at = now() where id = ${eventId}`,
  );
  await recordAudit(tx, {
    institutionId,
    actorUserId: deciderId,
    action: 'payroll.loan_change_rejected',
    entityType: 'staff_loan',
    entityId: e.loan_id,
    meta: { note },
  });
}
