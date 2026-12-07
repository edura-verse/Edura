import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import type { Actor } from '../../people/application/people.service.js';
import { feePayments, feeVouchers } from '../infrastructure/schema.js';
import { accrueLateFees, type LateFeeMode, MAX_MINOR } from './late-fees.js';

export type FeeStatus = 'paid' | 'overdue' | 'partial' | 'unpaid';

// Voucher rows from the fee_voucher_balances view (price + adjustments - payments) with a derived
// status. Status is never stored: it follows from the append-only records and today's date.
const VOUCHERS = sql`
  select b.id, b.title, b.net_minor as amount_minor, b.gross_minor, b.adjustments_minor, b.due_on::text as due_on,
    b.student_user_id, su.display_name as student_name, b.paid_minor as paid,
    v.charges, v.late_fee_mode, v.late_fee_minor,
    (select coalesce(sum(j.amount_minor), 0)::int from fee_adjustments j where j.voucher_id = b.id and j.kind = 'late_fee') as late_minor,
    case
      when b.paid_minor >= b.net_minor then 'paid'
      when b.due_on < (now() at time zone 'Asia/Karachi')::date then 'overdue'
      when b.paid_minor > 0 then 'partial'
      else 'unpaid'
    end as status
  from fee_voucher_balances b
  join fee_vouchers v on v.id = b.id
  join users su on su.id = b.student_user_id`;

type VoucherRow = {
  id: string;
  title: string;
  amount_minor: number;
  gross_minor: number;
  adjustments_minor: number;
  due_on: string;
  student_user_id: string;
  student_name: string;
  paid: number;
  status: FeeStatus;
  charges: Charge[];
  late_fee_mode: LateFeeMode | null;
  late_fee_minor: number | null;
  late_minor: number;
};
type Charge = { label: string; amountMinor: number };
const shape = (x: VoucherRow) => ({
  id: x.id,
  title: x.title,
  amountMinor: x.amount_minor,
  grossMinor: x.gross_minor,
  adjustmentsMinor: x.adjustments_minor,
  paidMinor: x.paid,
  balanceMinor: x.amount_minor - x.paid,
  dueOn: x.due_on,
  studentUserId: x.student_user_id,
  studentName: x.student_name,
  status: x.status,
  // The voucher's own amount, before the itemised extra charges.
  baseMinor: x.gross_minor - x.charges.reduce((n, c) => n + c.amountMinor, 0),
  charges: x.charges,
  lateFee: x.late_fee_mode ? { mode: x.late_fee_mode, amountMinor: x.late_fee_minor } : null,
  lateFeeChargedMinor: x.late_minor,
});

@Injectable()
export class FeesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  list(a: Actor) {
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx);
      return (
        await tx.execute<VoucherRow>(sql`${VOUCHERS} order by b.due_on desc, su.display_name`)
      ).rows.map(shape);
    });
  }

  /** One voucher per student. Only active students can be billed. */
  create(
    a: Actor,
    input: {
      title: string;
      amountMinor: number;
      dueOn: string;
      studentUserIds?: string[];
      allActive?: boolean;
      charges?: Charge[];
      lateFee?: { mode: LateFeeMode; amountMinor: number };
    },
  ) {
    const charges = input.charges ?? [];
    const total = input.amountMinor + charges.reduce((n, c) => n + c.amountMinor, 0);
    if (total > MAX_MINOR)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'charges', message: 'the voucher would be above PKR 21,474,836.47' },
      ]);
    return this.tenant(a, async (tx) => {
      const active = (
        await tx.execute<{ user_id: string }>(sql`
          select s.user_id from students s
          join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'`)
      ).rows.map((r) => r.user_id);
      const ids = input.allActive ? active : [...new Set(input.studentUserIds ?? [])];
      if (!ids.length) throw new AppError('STUDENT_NOT_ACTIVE');
      const activeSet = new Set(active);
      if (ids.some((i) => !activeSet.has(i))) throw new AppError('STUDENT_NOT_ACTIVE');
      await tx.insert(feeVouchers).values(
        ids.map((studentUserId) => ({
          institutionId: a.institutionId,
          studentUserId,
          title: input.title,
          amountMinor: total,
          dueOn: input.dueOn,
          charges,
          lateFeeMode: input.lateFee?.mode ?? null,
          lateFeeMinor: input.lateFee?.amountMinor ?? null,
          createdBy: a.userId,
        })),
      );
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'fees.vouchers_created',
        meta: { count: ids.length, title: input.title, amountMinor: total, lateFee: input.lateFee },
      });
      return { created: ids.length };
    });
  }

  get(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx, sql`and v.id = ${id}`);
      const [v] = (await tx.execute<VoucherRow>(sql`${VOUCHERS} where b.id = ${id}`)).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      const p = await tx.execute<{
        id: string;
        amount_minor: number;
        received_on: string;
        method: string;
        reference: string | null;
        recorded_by: string;
      }>(sql`
        select p.id, p.amount_minor, p.received_on::text as received_on, p.method, p.reference, u.display_name as recorded_by
        from fee_payments p join users u on u.id = p.recorded_by
        where p.voucher_id = ${id} order by p.received_on, p.recorded_at`);
      return {
        ...shape(v),
        payments: p.rows.map((x) => ({
          id: x.id,
          amountMinor: x.amount_minor,
          receivedOn: x.received_on,
          method: x.method,
          reference: x.reference,
          recordedBy: x.recorded_by,
        })),
      };
    });
  }

  /**
   * Deletes a voucher made by mistake. Only while nothing is recorded against it: payments and
   * adjustments are permanent, so a voucher with either is settled with a waiver instead.
   */
  remove(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      // Same lock as payments and adjustments, so neither can land on a voucher being deleted.
      const [v] = (
        await tx.execute<{ title: string; student_user_id: string; amount_minor: number }>(
          sql`select title, student_user_id, amount_minor from fee_vouchers where id = ${id} for update`,
        )
      ).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      const used = await tx.execute(sql`
        select 1 from fee_payments where voucher_id = ${id}
        union all select 1 from fee_adjustments where voucher_id = ${id} limit 1`);
      if (used.rows.length) throw new AppError('VOUCHER_HAS_RECORDS');
      await tx.execute(sql`delete from fee_vouchers where id = ${id}`);
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'fees.voucher_deleted',
        entityType: 'fee_voucher',
        entityId: id,
        meta: { title: v.title, studentUserId: v.student_user_id, amountMinor: v.amount_minor },
      });
    });
  }

  /** Records money received. Append-only: a mistake is corrected by the school, never edited away. */
  pay(
    a: Actor,
    id: string,
    input: { amountMinor: number; receivedOn: string; method: string; reference?: string },
  ) {
    return this.tenant(a, async (tx) => {
      // Lock the voucher so two simultaneous payments cannot together exceed what is owed.
      await tx.execute(sql`select 1 from fee_vouchers where id = ${id} for update`);
      const [v] = (
        await tx.execute<{ amount_minor: number }>(
          sql`select net_minor as amount_minor from fee_voucher_balances where id = ${id}`,
        )
      ).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      const [{ paid } = { paid: 0 }] = (
        await tx.execute<{ paid: number }>(
          sql`select coalesce(sum(amount_minor), 0)::int as paid from fee_payments where voucher_id = ${id}`,
        )
      ).rows;
      if (paid + input.amountMinor > v.amount_minor) throw new AppError('FEE_OVERPAYMENT');
      const [row] = await tx
        .insert(feePayments)
        .values({
          institutionId: a.institutionId,
          voucherId: id,
          amountMinor: input.amountMinor,
          receivedOn: input.receivedOn,
          method: input.method,
          reference: input.reference || null,
          recordedBy: a.userId,
        })
        .returning({ id: feePayments.id });
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'fees.payment_recorded',
        entityType: 'fee_voucher',
        entityId: id,
        meta: { amountMinor: input.amountMinor, method: input.method },
      });
      return { id: row?.id, balanceMinor: v.amount_minor - paid - input.amountMinor };
    });
  }

  forStudents(a: Actor, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    const ids = sql.join(
      studentIds.map((i) => sql`${i}`),
      sql`, `,
    );
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx, sql`and v.student_user_id in (${ids})`);
      return (
        await tx.execute<VoucherRow>(sql`
          ${VOUCHERS} where b.student_user_id in (${ids}) order by b.due_on desc`)
      ).rows.map(shape);
    });
  }
}
