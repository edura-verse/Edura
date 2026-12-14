import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { allocate } from '../domain/allocation.js';
import { splitEvenly } from '../domain/money.js';
import { applyAdjustment } from './adjustments.js';
import { accrueLateFees } from './late-fees.js';
import { receiptByKey, recordPayments } from './payments.js';

type OpenRow = {
  id: string;
  voucher_no: number;
  title: string;
  due_on: string;
  balance_minor: number;
};

@Injectable()
export class CollectionsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  private async open(tx: Tx, studentUserId: string): Promise<OpenRow[]> {
    await accrueLateFees(tx, sql`and v.student_user_id = ${studentUserId}`);
    return (
      await tx.execute<OpenRow>(sql`
        select b.id, v.voucher_no, b.title, b.due_on::text as due_on, b.balance_minor
        from fee_voucher_balances b join fee_vouchers v on v.id = b.id
        where b.student_user_id = ${studentUserId} and b.balance_minor > 0
        order by b.due_on, v.voucher_no`)
    ).rows;
  }

  private plan(open: OpenRow[], amountMinor: number) {
    const parts = allocate(
      amountMinor,
      open.map((v) => ({
        id: v.id,
        dueOn: v.due_on,
        voucherNo: v.voucher_no,
        balanceMinor: v.balance_minor,
      })),
    );
    if (!parts) throw new AppError('FEE_OVERPAYMENT');
    return parts.map((p) => {
      const v = open.find((o) => o.id === p.voucherId) as OpenRow;
      return {
        voucherId: p.voucherId,
        voucherNo: v.voucher_no,
        title: v.title,
        dueOn: v.due_on,
        amountMinor: p.amountMinor,
        balanceAfterMinor: v.balance_minor - p.amountMinor,
      };
    });
  }

  /** What "Collect for student" would do with this amount: oldest open vouchers first. Writes nothing. */
  preview(a: Actor, studentUserId: string, amountMinor: number) {
    return this.tenant(a, async (tx) => {
      const open = await this.open(tx, studentUserId);
      return {
        owedMinor: open.reduce((n, v) => n + v.balance_minor, 0),
        allocations: this.plan(open, amountMinor),
      };
    });
  }

  /** One amount from a family, spread over the student's oldest open vouchers, under one receipt. */
  collect(
    a: Actor,
    studentUserId: string,
    i: {
      amountMinor: number;
      receivedOn: string;
      method: string;
      reference?: string;
      idempotencyKey?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const [st] = (
        await tx.execute<{ n: number }>(
          sql`select 1 as n from students where user_id = ${studentUserId}`,
        )
      ).rows;
      if (!st) throw new AppError('RESOURCE_NOT_FOUND');
      // A repeated key answers with the first receipt before anything is worked out again.
      const old = i.idempotencyKey ? await receiptByKey(tx, a, i.idempotencyKey) : null;
      if (old) {
        if (old.studentUserId !== studentUserId || old.totalMinor !== i.amountMinor)
          throw new AppError('RESOURCE_CONFLICT');
        return this.shape(tx, studentUserId, old);
      }
      const open = await this.open(tx, studentUserId);
      const parts = this.plan(open, i.amountMinor);
      const r = await recordPayments(tx, a, {
        studentUserId,
        allocations: parts.map((p) => ({ voucherId: p.voucherId, amountMinor: p.amountMinor })),
        receivedOn: i.receivedOn,
        method: i.method,
        reference: i.reference,
        source: 'counter',
        idempotencyKey: i.idempotencyKey,
      });
      return this.shape(tx, studentUserId, r);
    });
  }

  private async shape(
    tx: Tx,
    studentUserId: string,
    r: {
      receiptId: string;
      receiptNo: number;
      totalMinor: number;
      payments: { voucherId: string; amountMinor: number }[];
      replay: boolean;
    },
  ) {
    const info = (
      await tx.execute<{
        id: string;
        voucher_no: number;
        title: string;
        balance_minor: number;
      }>(sql`
        select b.id, v.voucher_no, b.title, b.balance_minor from fee_voucher_balances b join fee_vouchers v on v.id = b.id
        where b.student_user_id = ${studentUserId}`)
    ).rows;
    return {
      receiptId: r.receiptId,
      receiptNo: r.receiptNo,
      totalMinor: r.totalMinor,
      replay: r.replay,
      allocations: r.payments.map((p) => {
        const v = info.find((x) => x.id === p.voucherId);
        return {
          voucherId: p.voucherId,
          voucherNo: v?.voucher_no,
          title: v?.title,
          amountMinor: p.amountMinor,
          balanceAfterMinor: v?.balance_minor,
        };
      }),
      balanceMinor: info.reduce((n, v) => n + v.balance_minor, 0),
    };
  }

  /**
   * Splits what is still owed on a voucher into 2 to 12 installment vouchers, each with its own number,
   * due date and (copied) late-fee rule. The original is closed by an 'installment_split' adjustment for
   * the balance it hands over, so no money is counted twice. Installment vouchers cannot be split again.
   */
  split(
    a: Actor,
    voucherId: string,
    i: { dueDates: string[]; amountsMinor?: number[]; idempotencyKey?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const kids = async () =>
        (
          await tx.execute<{
            id: string;
            voucher_no: number;
            installment_no: number;
            due_on: string;
            amount_minor: number;
          }>(
            sql`select id, voucher_no, installment_no, due_on::text as due_on, amount_minor from fee_vouchers where parent_voucher_id = ${voucherId} order by installment_no`,
          )
        ).rows.map((k) => ({
          id: k.id,
          voucherNo: k.voucher_no,
          no: k.installment_no,
          dueOn: k.due_on,
          amountMinor: k.amount_minor,
        }));
      if (i.idempotencyKey) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`fee-split:${a.institutionId}:${i.idempotencyKey}`}, 0))`,
        );
        const [old] = (
          await tx.execute(
            sql`select 1 from fee_adjustments where idempotency_key = ${i.idempotencyKey} and voucher_id = ${voucherId} and kind = 'installment_split'`,
          )
        ).rows;
        if (old) return { installments: await kids(), replay: true };
      }
      const n = i.dueDates.length;
      if (n < 2 || n > 12 || i.dueDates.some((d, k) => k > 0 && d <= (i.dueDates[k - 1] as string)))
        throw new AppError('VALIDATION_FAILED', [
          { path: 'dueDates', message: 'give 2 to 12 due dates, each after the one before' },
        ]);
      await tx.execute(sql`select 1 from fee_vouchers where id = ${voucherId} for update`);
      await accrueLateFees(tx, sql`and v.id = ${voucherId}`);
      const [v] = (
        await tx.execute<{
          student_user_id: string;
          campus_id: string;
          title: string;
          fee_head_id: string | null;
          late_fee_mode: string | null;
          late_fee_minor: number | null;
          split_at: string | null;
          parent_voucher_id: string | null;
          balance_minor: number;
        }>(sql`
          select v.student_user_id, v.campus_id, v.title, v.fee_head_id, v.late_fee_mode, v.late_fee_minor, v.split_at,
            v.parent_voucher_id, b.balance_minor
          from fee_vouchers v join fee_voucher_balances b on b.id = v.id where v.id = ${voucherId}`)
      ).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      if (v.split_at || v.parent_voucher_id || v.balance_minor <= 0)
        throw new AppError('FEE_VOUCHER_SPLIT');
      const parts = i.amountsMinor ?? splitEvenly(v.balance_minor, n);
      if (
        parts.length !== n ||
        parts.some((x) => x <= 0) ||
        parts.reduce((s, x) => s + x, 0) !== v.balance_minor
      )
        throw new AppError('VALIDATION_FAILED', [
          {
            path: 'amounts',
            message: `the installments must add up to the balance, ${v.balance_minor / 100}`,
          },
        ]);
      for (const [k, due] of i.dueDates.entries())
        await tx.execute(sql`
          insert into fee_vouchers (institution_id, campus_id, student_user_id, title, amount_minor, due_on, created_by,
            fee_head_id, late_fee_mode, late_fee_minor, parent_voucher_id, installment_no, installment_count)
          values (${a.institutionId}, ${v.campus_id}, ${v.student_user_id}, ${`${v.title} (installment ${k + 1} of ${n})`},
            ${parts[k]}, ${due}::date, ${a.userId}, ${v.fee_head_id}, ${v.late_fee_mode}, ${v.late_fee_minor},
            ${voucherId}, ${k + 1}, ${n})`);
      await applyAdjustment(tx, a, {
        voucherId,
        kind: 'installment_split',
        delta: -v.balance_minor,
        reason: `Balance moved to ${n} installments`,
        idempotencyKey: i.idempotencyKey,
      });
      await tx.execute(sql`update fee_vouchers set split_at = now() where id = ${voucherId}`);
      const made = await kids();
      await this.audit(tx, a, 'fees.voucher_split', 'fee_voucher', voucherId, {
        installments: n,
        balanceMinor: v.balance_minor,
        voucherNos: made.map((k) => k.voucherNo),
      });
      return { installments: made, replay: false };
    });
  }
}
