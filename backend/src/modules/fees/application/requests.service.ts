import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { type AdjustmentKind, applyAdjustment } from './adjustments.js';
import { APPROVALS, type ApprovalsPort } from './approvals-port.js';

type Who = { institutionId: string; userId: string };
const pkr = (m: number) => `PKR ${(Math.abs(m) / 100).toLocaleString('en-PK')}`;

type RequestRow = {
  id: string;
  kind: 'refund' | 'adjustment';
  voucher_id: string;
  amount_minor: number;
  method: string | null;
  reference: string | null;
  adjustment_kind: AdjustmentKind | null;
  on_date: string | null;
  reason: string;
  requested_by: string;
  idempotency_key: string | null;
};

const lockRequest = async (tx: Tx, id: string): Promise<RequestRow> => {
  const [r] = (
    await tx.execute<RequestRow & { status: string }>(sql`
      select id, kind, voucher_id, amount_minor, method, reference, adjustment_kind, on_date::text as on_date, reason,
        requested_by, idempotency_key, status from fee_requests where id = ${id} for update`)
  ).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  if (r.status !== 'pending') throw new AppError('FEE_REQUEST_NOT_PENDING');
  return r;
};

const auditRequest = (tx: Tx, who: Who, action: string, r: RequestRow) =>
  recordAudit(tx, {
    institutionId: who.institutionId,
    actorUserId: who.userId,
    action,
    entityType: 'fee_voucher',
    entityId: r.voucher_id,
    meta: { requestId: r.id, amountMinor: r.amount_minor, reason: r.reason },
  });

/**
 * Approval handler for fee_refund and fee_adjustment_high: writes the money record. Runs in the same
 * transaction as the decision, so a request is never approved without its refund or adjustment.
 */
export async function approveFeeRequest(tx: Tx, who: Who, id: string) {
  const r = await lockRequest(tx, id);
  await tx.execute(
    sql`update fee_requests set status = 'approved', decided_by = ${who.userId}, decided_at = now() where id = ${id}`,
  );
  if (r.kind === 'refund') {
    await tx.execute(sql`
      insert into fee_refunds (institution_id, campus_id, voucher_id, request_id, amount_minor, method, reference, reason,
        refunded_on, recorded_by, idempotency_key)
      select q.institution_id, q.campus_id, q.voucher_id, q.id, q.amount_minor, q.method, q.reference, q.reason,
        coalesce(q.on_date, (now() at time zone 'Asia/Karachi')::date), q.requested_by, q.idempotency_key
      from fee_requests q where q.id = ${id}`);
    await auditRequest(tx, who, 'fees.refund_recorded', r);
  } else {
    await applyAdjustment(tx, who, {
      voucherId: r.voucher_id,
      kind: r.adjustment_kind as AdjustmentKind,
      delta: r.amount_minor,
      reason: r.reason,
    });
    await auditRequest(tx, who, 'fees.adjustment_approved', r);
  }
}

export async function rejectFeeRequest(tx: Tx, who: Who, id: string, note?: string) {
  const r = await lockRequest(tx, id);
  await tx.execute(
    sql`update fee_requests set status = 'rejected', decided_by = ${who.userId}, decided_at = now(), decision_note = ${note ?? null} where id = ${id}`,
  );
  await auditRequest(tx, who, `fees.${r.kind}_rejected`, r);
}

/** Approval cancelled by the engine (the requester withdrew it). */
export async function cancelFeeRequest(tx: Tx, who: Who, id: string) {
  const r = await tx.execute(
    sql`update fee_requests set status = 'cancelled', decided_by = ${who.userId}, decided_at = now() where id = ${id} and status = 'pending'`,
  );
  if (!r.rowCount) throw new AppError('FEE_REQUEST_NOT_PENDING');
}

/**
 * Refunds and large adjustments. Each is a pending fee_requests row plus an approval request; the
 * money record (fee_refunds, or a fee_adjustments row) is written only by the approval handlers, in
 * the approval's own transaction. A database trigger refuses a refund without an approved request.
 */
@Injectable()
export class RequestsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(APPROVALS) private readonly approvals: ApprovalsPort,
  ) {
    super(db);
  }

  requestRefund(
    a: Actor,
    voucherId: string,
    i: {
      amountMinor: number;
      method: string;
      reference?: string;
      reason: string;
      refundedOn: string;
      idempotencyKey?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      if (i.idempotencyKey) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`fee-request:${a.institutionId}:${i.idempotencyKey}`}, 0))`,
        );
        const [old] = (
          await tx.execute<{
            id: string;
            status: string;
            voucher_id: string;
            amount_minor: number;
          }>(
            sql`select id, status, voucher_id, amount_minor from fee_requests where idempotency_key = ${i.idempotencyKey}`,
          )
        ).rows;
        if (old) {
          if (old.voucher_id !== voucherId || old.amount_minor !== i.amountMinor)
            throw new AppError('RESOURCE_CONFLICT');
          return { id: old.id, status: old.status };
        }
      }
      await tx.execute(sql`select 1 from fee_vouchers where id = ${voucherId} for update`);
      const [v] = (
        await tx.execute<{
          voucher_no: number;
          campus_id: string;
          student: string;
          payments: number;
          refunded: number;
          pending: number;
        }>(sql`
          select v.voucher_no, v.campus_id, su.display_name as student, b.payments_minor as payments, b.refunded_minor as refunded,
            (select coalesce(sum(q.amount_minor), 0)::int from fee_requests q
              where q.voucher_id = v.id and q.kind = 'refund' and q.status = 'pending') as pending
          from fee_vouchers v join fee_voucher_balances b on b.id = v.id join users su on su.id = v.student_user_id
          where v.id = ${voucherId}`)
      ).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      if (i.amountMinor > v.payments - v.refunded - v.pending)
        throw new AppError('FEE_REFUND_EXCEEDS');
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into fee_requests (institution_id, campus_id, kind, voucher_id, amount_minor, method, reference, on_date,
            reason, requested_by, idempotency_key)
          values (${a.institutionId}, ${v.campus_id}, 'refund', ${voucherId}, ${i.amountMinor}, ${i.method},
            ${i.reference || null}, ${i.refundedOn}::date, ${i.reason}, ${a.userId}, ${i.idempotencyKey ?? null})
          returning id`)
      ).rows;
      const id = row?.id as string;
      // The institute may have switched approval off for refunds; then it is recorded at once.
      const done = !(await this.approvals.required(tx, 'fee_refund'));
      if (!done)
        await this.approvals.request(tx, a, {
          kind: 'fee_refund',
          subjectId: id,
          summary: `Refund ${pkr(i.amountMinor)} on voucher ${v.voucher_no} (${v.student})`,
          amountMinor: i.amountMinor,
          campusId: v.campus_id,
        });
      if (done) await approveFeeRequest(tx, a, id);
      await this.audit(tx, a, 'fees.refund_requested', 'fee_voucher', voucherId, {
        voucherNo: v.voucher_no,
        amountMinor: i.amountMinor,
        method: i.method,
        reason: i.reason,
        requestId: id,
      });
      return { id, status: done ? 'approved' : 'pending' };
    });
  }

  /** A reduction above the institute's threshold: waits for fee_adjustment_high instead of applying. Called inside the caller's tx. */
  async requestAdjustment(
    tx: Tx,
    a: Actor,
    voucherId: string,
    i: { kind: AdjustmentKind; delta: number; reason: string; idempotencyKey?: string },
  ) {
    const [v] = (
      await tx.execute<{ voucher_no: number; campus_id: string; student: string }>(sql`
        select v.voucher_no, v.campus_id, su.display_name as student from fee_vouchers v
        join users su on su.id = v.student_user_id where v.id = ${voucherId}`)
    ).rows;
    if (!v) throw new AppError('RESOURCE_NOT_FOUND');
    const [row] = (
      await tx.execute<{ id: string }>(sql`
        insert into fee_requests (institution_id, campus_id, kind, voucher_id, amount_minor, adjustment_kind, reason,
          requested_by, idempotency_key)
        values (${a.institutionId}, ${v.campus_id}, 'adjustment', ${voucherId}, ${i.delta}, ${i.kind}, ${i.reason},
          ${a.userId}, ${i.idempotencyKey ?? null})
        returning id`)
    ).rows;
    const id = row?.id as string;
    await this.approvals.request(tx, a, {
      kind: 'fee_adjustment_high',
      subjectId: id,
      summary: `${i.kind} of ${pkr(i.delta)} on voucher ${v.voucher_no} (${v.student})`,
      amountMinor: Math.abs(i.delta),
      campusId: v.campus_id,
    });
    await this.audit(tx, a, 'fees.adjustment_requested', 'fee_voucher', voucherId, {
      voucherNo: v.voucher_no,
      kind: i.kind,
      amountMinor: i.delta,
      reason: i.reason,
      requestId: id,
    });
    return { id, status: 'pending' as const };
  }

  list(a: Actor, f: { kind?: string; status?: string }) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          kind: string;
          voucher_id: string;
          voucher_no: number;
          student: string;
          amount_minor: number;
          method: string | null;
          reference: string | null;
          adjustment_kind: string | null;
          on_date: string | null;
          reason: string;
          status: string;
          requested_by: string;
          decided_by: string | null;
          decided_at: string | null;
          decision_note: string | null;
          created_at: string;
        }>(sql`
          select q.id, q.kind, q.voucher_id, v.voucher_no, su.display_name as student, q.amount_minor, q.method, q.reference,
            q.adjustment_kind, q.on_date::text as on_date, q.reason, q.status, ru.display_name as requested_by,
            du.display_name as decided_by, q.decided_at::text as decided_at, q.decision_note, q.created_at::text as created_at
          from fee_requests q join fee_vouchers v on v.id = q.voucher_id join users su on su.id = v.student_user_id
          join users ru on ru.id = q.requested_by left join users du on du.id = q.decided_by
          where true ${f.kind ? sql`and q.kind = ${f.kind}` : sql``} ${f.status ? sql`and q.status = ${f.status}` : sql``}
          order by q.created_at desc limit 500`)
      ).rows.map((x) => ({
        id: x.id,
        kind: x.kind,
        voucherId: x.voucher_id,
        voucherNo: x.voucher_no,
        studentName: x.student,
        amountMinor: x.amount_minor,
        method: x.method,
        reference: x.reference,
        adjustmentKind: x.adjustment_kind,
        onDate: x.on_date,
        reason: x.reason,
        status: x.status,
        requestedBy: x.requested_by,
        decidedBy: x.decided_by,
        decidedAt: x.decided_at,
        decisionNote: x.decision_note,
        createdAt: x.created_at,
      })),
    );
  }

  /** The person who asked, or anyone allowed to manage finance, withdraws a request nobody has decided yet. */
  cancel(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(
        sql`update fee_requests set status = 'cancelled', decided_by = ${a.userId}, decided_at = now() where id = ${id} and status = 'pending'`,
      );
      if (!r.rowCount) throw new AppError('FEE_REQUEST_NOT_PENDING');
      await this.audit(tx, a, 'fees.request_cancelled', 'fee_request', id);
    });
  }
}
