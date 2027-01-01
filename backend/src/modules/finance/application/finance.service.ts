import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import {
  type AdjustmentKind,
  applyAdjustment,
  signed,
} from '../../fees/application/adjustments.js'; // os-s2
import { APPROVALS, type ApprovalsPort } from '../../fees/application/approvals-port.js'; // os-s2
import { applyStandingConcessions } from '../../fees/application/concessions.service.js'; // os-s2
import { notifyVouchersIssued } from '../../fees/application/fees.service.js';
import { accrueLateFees, MAX_MINOR } from '../../fees/application/late-fees.js';
import { RequestsService } from '../../fees/application/requests.service.js'; // os-s2
import { emitEvent } from '../../integrations/application/webhooks.js';
import { feeStructures, ledgerEntries } from '../infrastructure/schema.js';

export type { AdjustmentKind }; // os-s2: lives in fees/application/adjustments.ts
export { MAX_MINOR };

const inList = (ids: string[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

@Injectable()
export class FinanceService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(APPROVALS) private readonly approvals: ApprovalsPort, // os-s2
    @Inject(RequestsService) private readonly requests: RequestsService, // os-s2
  ) {
    super(db);
  }

  // ── Fee structures ─────────────────────────────────────────────────────
  listStructures(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          kind: string;
          amount_minor: number;
          active: boolean;
          class_name: string | null;
          student_name: string | null;
          campus_id: string | null;
          fee_head_id: string | null;
          head_name: string | null;
        }>(sql`
          select f.id, f.campus_id, f.name, f.kind, f.amount_minor, f.active, c.name as class_name, u.display_name as student_name,
            f.fee_head_id, h.name as head_name
          from fee_structures f left join classes c on c.id = f.class_id left join users u on u.id = f.student_user_id
          left join fee_heads h on h.id = f.fee_head_id
          order by f.active desc, f.name`)
      ).rows.map((x) => ({
        id: x.id,
        name: x.name,
        kind: x.kind,
        amountMinor: x.amount_minor,
        active: x.active,
        className: x.class_name,
        studentName: x.student_name,
        campusId: x.campus_id,
        feeHeadId: x.fee_head_id,
        headName: x.head_name,
      })),
    );
  }

  createStructure(
    a: Actor,
    input: {
      name: string;
      kind: string;
      amountMinor: number;
      classId?: string;
      studentUserId?: string;
      feeHeadId?: string; // os-s2
    },
  ) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(feeStructures)
        .values({ institutionId: a.institutionId, ...input })
        .returning({ id: feeStructures.id });
      await this.audit(tx, a, 'finance.structure_created', 'fee_structure', row?.id, {
        name: input.name,
        kind: input.kind,
        amountMinor: input.amountMinor,
      });
      return { id: row?.id as string };
    });
  }

  setStructureActive(a: Actor, id: string, active: boolean) {
    return this.tenant(a, async (tx) => {
      const r = await tx
        .update(feeStructures)
        .set({ active })
        .where(eq(feeStructures.id, id))
        .returning({ id: feeStructures.id, name: feeStructures.name });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'finance.structure_active_set', 'fee_structure', id, {
        name: r[0]?.name,
        active,
      });
    });
  }

  /**
   * Vouchers for one period (e.g. "2026-05") from a structure: a class's current students, one
   * student, or every active student. Running it twice for the same period creates nothing new.
   */
  generate(a: Actor, structureId: string, input: { period: string; dueOn: string }) {
    return this.tenant(a, async (tx) => {
      const [f] = await tx.select().from(feeStructures).where(eq(feeStructures.id, structureId));
      if (!f?.active) throw new AppError('RESOURCE_NOT_FOUND');
      let ids: string[];
      if (f.studentUserId) {
        ids = [f.studentUserId];
      } else if (f.classId) {
        // The class's own year must be a current one: nobody is billed for a past or future year.
        ids = (
          await tx.execute<{ student_user_id: string }>(sql`
          select e.student_user_id from class_enrolments e join memberships m on m.institution_id = e.institution_id and m.user_id = e.student_user_id and m.status = 'active'
          join academic_sessions y on y.id = e.session_id and y.is_current
          where e.class_id = ${f.classId} and e.status = 'enrolled'`)
        ).rows.map((r) => r.student_user_id);
      } else {
        ids = (
          await tx.execute<{ user_id: string }>(sql`
          select s.user_id from students s join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'`)
        ).rows.map((r) => r.user_id);
      }
      if (!ids.length) return { created: 0, skipped: 0 };
      const r = await tx.execute(sql`
        insert into fee_vouchers (institution_id, student_user_id, title, amount_minor, due_on, created_by, structure_id, period, fee_head_id)
        select ${a.institutionId}, s, ${`${f.name} ${input.period}`}, ${f.amountMinor}, ${input.dueOn}::date, ${a.userId}, ${f.id}, ${input.period}, ${f.feeHeadId}
        from unnest(array[${inList(ids)}]::uuid[]) as s
        on conflict (institution_id, structure_id, student_user_id, period) where structure_id is not null do nothing
        returning id, student_user_id`);
      const created = r.rowCount ?? 0;
      const made = r.rows as { id: string; student_user_id: string }[];
      // os-s2: standing concessions and the sibling rule, once, on the vouchers just made.
      await applyStandingConcessions(
        this.db,
        tx,
        a,
        made.map((x) => x.id),
      );
      if (created)
        await emitEvent(tx, a.institutionId, 'fee_voucher.created', {
          voucherIds: made.map((x) => x.id),
          studentIds: made.map((x) => x.student_user_id),
          count: created,
        });
      await notifyVouchersIssued(
        tx,
        a.institutionId,
        made.map((x) => x.student_user_id),
        { title: `${f.name} ${input.period}`, amountMinor: f.amountMinor, dueOn: input.dueOn },
      );
      await this.audit(tx, a, 'finance.vouchers_generated', 'fee_structure', f.id, {
        name: f.name,
        period: input.period,
        count: created,
      });
      return { created, skipped: ids.length - created };
    });
  }

  // ── Adjustments ────────────────────────────────────────────────────────
  /** Scholarships, discounts, waivers and manual charges. The reason and the authoriser are always recorded. */
  adjust(
    a: Actor,
    voucherId: string,
    input: { kind: AdjustmentKind; amountMinor: number; reason: string; idempotencyKey?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const delta = signed(input.kind, input.amountMinor);
      // os-s2: a reduction above the institute's threshold (set in Fee Adjustments; none by default) waits
      // for a fee_adjustment_high decision instead of applying at once.
      const [cfg] = (
        await tx.execute<{ t: number | null }>(
          sql`select adjustment_threshold_minor as t from fee_settings`,
        )
      ).rows;
      if (
        delta < 0 &&
        cfg?.t != null &&
        -delta >= cfg.t &&
        (await this.approvals.required(tx, 'fee_adjustment_high'))
      ) {
        const r = await this.requests.requestAdjustment(tx, a, voucherId, {
          kind: input.kind,
          delta,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
        });
        return { id: r.id, status: 'pending_approval' as const, netMinor: null };
      }
      const r = await applyAdjustment(tx, a, {
        voucherId,
        kind: input.kind,
        delta,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      });
      if (!r.replay)
        await this.audit(tx, a, 'finance.adjustment_added', 'fee_voucher', voucherId, {
          voucherNo: r.voucherNo,
          studentUserId: r.studentUserId,
          kind: input.kind,
          reason: input.reason,
          changes: {
            [`${input.kind}Minor`]: [0, input.amountMinor],
            totalMinor: [r.netBefore, r.netMinor],
          },
        });
      return { id: r.id, status: 'applied' as const, netMinor: r.netMinor };
    });
  }

  listAdjustments(a: Actor, voucherId?: string) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          voucher_id: string;
          title: string;
          student: string;
          kind: string;
          amount_minor: number;
          reason: string;
          by: string;
          at: string;
        }>(sql`
          select j.id, j.voucher_id, v.title, su.display_name as student, j.kind, j.amount_minor, j.reason, au.display_name as by, j.created_at::text as at
          from fee_adjustments j join fee_vouchers v on v.id = j.voucher_id join users su on su.id = v.student_user_id join users au on au.id = j.authorized_by
          ${voucherId ? sql`where j.voucher_id = ${voucherId}` : sql``} order by j.created_at desc limit 500`)
      ).rows.map((x) => ({
        id: x.id,
        voucherId: x.voucher_id,
        title: x.title,
        student: x.student,
        kind: x.kind,
        amountMinor: x.amount_minor,
        reason: x.reason,
        authorizedBy: x.by,
        at: x.at,
      })),
    );
  }

  /**
   * Adds a late fee to every overdue, unpaid-in-full voucher that has not been charged one yet.
   * Vouchers with their own late-fee rule are left to it.
   */
  applyLateFees(a: Actor, amountMinor: number, reason: string) {
    return this.tenant(a, async (tx) => {
      // One run at a time per school, so two overlapping runs cannot both charge the same voucher.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`late-fees:${a.institutionId}`}, 0))`,
      );
      const today = await todayFor(tx);
      // Lock the overdue vouchers as adjust() and pay() do, so the int4 bound below sees their latest adjustments.
      await tx.execute(sql`select 1 from fee_vouchers where due_on < ${today}::date for update`);
      const r = await tx.execute(sql`
        insert into fee_adjustments (institution_id, voucher_id, kind, amount_minor, reason, authorized_by)
        select b.institution_id, b.id, 'late_fee', ${amountMinor}, ${reason}, ${a.userId}
        from fee_voucher_balances b
        where b.due_on < ${today}::date and b.balance_minor > 0 and b.net_minor::bigint + ${amountMinor} <= ${MAX_MINOR}
          and not exists (select 1 from fee_adjustments j where j.voucher_id = b.id and j.kind = 'late_fee')
          and not exists (select 1 from fee_vouchers v where v.id = b.id and v.late_fee_mode is not null)`);
      await this.audit(tx, a, 'finance.late_fees_applied', undefined, undefined, {
        amountMinor,
        count: r.rowCount ?? 0,
        reason,
      });
      return { charged: r.rowCount ?? 0 };
    });
  }

  // ── Income & expenses ──────────────────────────────────────────────────
  listLedger(a: Actor, f: { from?: string; to?: string; kind?: string }) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          kind: string;
          category: string;
          amount_minor: number;
          on_date: string;
          reference: string | null;
          note: string | null;
          attachment_ref: string | null;
          by: string;
          voided: boolean;
          void_reason: string | null;
        }>(sql`
          select l.id, l.kind, l.category, l.amount_minor, l.on_date::text, l.reference, l.note, l.attachment_ref, u.display_name as by, l.voided_at is not null as voided, l.void_reason
          from ledger_entries l join users u on u.id = l.recorded_by
          where true ${f.from ? sql`and l.on_date >= ${f.from}::date` : sql``} ${f.to ? sql`and l.on_date <= ${f.to}::date` : sql``} ${f.kind ? sql`and l.kind = ${f.kind}` : sql``}
          order by l.on_date desc, l.created_at desc limit 1000`)
      ).rows.map((x) => ({
        id: x.id,
        kind: x.kind,
        category: x.category,
        amountMinor: x.amount_minor,
        onDate: x.on_date,
        reference: x.reference,
        note: x.note,
        attachmentRef: x.attachment_ref,
        recordedBy: x.by,
        voided: x.voided,
        voidReason: x.void_reason,
      })),
    );
  }

  addLedger(
    a: Actor,
    input: {
      kind: 'income' | 'expense';
      category: string;
      amountMinor: number;
      onDate: string;
      reference?: string;
      note?: string;
      attachmentRef?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(ledgerEntries)
        .values({ institutionId: a.institutionId, ...input, recordedBy: a.userId })
        .returning({ id: ledgerEntries.id });
      await this.audit(tx, a, 'finance.ledger_added', 'ledger_entry', row?.id, {
        kind: input.kind,
        category: input.category,
        amountMinor: input.amountMinor,
        onDate: input.onDate,
      });
      return { id: row?.id as string };
    });
  }

  /** Entries are never deleted: a mistake is voided with a reason and drops out of the totals. */
  voidLedger(a: Actor, id: string, reason: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(
        sql`update ledger_entries set voided_at = now(), void_reason = ${reason} where id = ${id} and voided_at is null`,
      );
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'finance.ledger_voided', 'ledger_entry', id, { reason });
    });
  }

  async ledgerCsv(a: Actor, f: { from?: string; to?: string; kind?: string }) {
    const rows = await this.listLedger(a, f);
    const esc = (v: unknown) => {
      // A bare CR would end the row in some readers and start an unguarded cell, so make it LF and quote it.
      const s = String(v ?? '').replace(/\r\n?/g, '\n');
      // Neutralise spreadsheet formulas in user-typed text.
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    return ['Date,Type,Category,Amount (PKR),Reference,Note,Recorded by,Voided']
      .concat(
        rows.map((r) =>
          [
            r.onDate,
            r.kind,
            r.category,
            (r.amountMinor / 100).toFixed(2),
            r.reference,
            r.note,
            r.recordedBy,
            r.voided ? 'yes' : '',
          ]
            .map(esc)
            .join(','),
        ),
      )
      .join('\n');
  }

  // ── Overview and reports ───────────────────────────────────────────────
  overview(a: Actor) {
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx);
      const today = await todayFor(tx);
      // Money sums are bigint (a school's total can pass int4); pg returns them as strings.
      const [t] = (
        await tx.execute<{
          gross: string;
          adj: string;
          net: string;
          paid: string;
          outstanding: string;
          overdue: string;
          vouchers: number;
        }>(sql`
        select coalesce(sum(gross_minor), 0)::bigint as gross, coalesce(sum(adjustments_minor), 0)::bigint as adj, coalesce(sum(net_minor), 0)::bigint as net,
          coalesce(sum(paid_minor), 0)::bigint as paid, coalesce(sum(balance_minor), 0)::bigint as outstanding,
          coalesce(sum(balance_minor) filter (where due_on < ${today}::date and balance_minor > 0), 0)::bigint as overdue, count(*)::int as vouchers
        from fee_voucher_balances`)
      ).rows;
      const months = await tx.execute<{ month: string; collected: string }>(sql`
        select to_char(m, 'YYYY-MM') as month,
          coalesce((select sum(amount_minor) from fee_payments p where date_trunc('month', p.received_on) = m), 0)::bigint as collected
        from generate_series(date_trunc('month', ${today}::date) - interval '11 months', date_trunc('month', ${today}::date), interval '1 month') m order by 1`);
      const [l] = (
        await tx.execute<{ income: string; expense: string }>(sql`
        select coalesce(sum(amount_minor) filter (where kind = 'income'), 0)::bigint as income, coalesce(sum(amount_minor) filter (where kind = 'expense'), 0)::bigint as expense
        from ledger_entries where voided_at is null`)
      ).rows;
      const byCat = await tx.execute<{ kind: string; category: string; total: string }>(sql`
        select kind, category, sum(amount_minor)::bigint as total from ledger_entries where voided_at is null group by 1, 2 order by 1, 3 desc`);
      const paid = Number(t?.paid ?? 0);
      const income = Number(l?.income ?? 0);
      const expense = Number(l?.expense ?? 0);
      return {
        generatedMinor: Number(t?.gross ?? 0),
        adjustmentsMinor: Number(t?.adj ?? 0),
        dueMinor: Number(t?.net ?? 0),
        collectedMinor: paid,
        outstandingMinor: Number(t?.outstanding ?? 0),
        overdueMinor: Number(t?.overdue ?? 0),
        vouchers: t?.vouchers ?? 0,
        monthly: months.rows.map((x) => ({ month: x.month, collected: Number(x.collected) })),
        ledger: {
          incomeMinor: income,
          expenseMinor: expense,
          byCategory: byCat.rows.map((x) => ({
            kind: x.kind,
            category: x.category,
            totalMinor: Number(x.total),
          })),
        },
        // Everything the school received (fees + other income) less what it spent.
        netPositionMinor: paid + income - expense,
      };
    });
  }

  /** Who recorded how much money, per person and method. */
  collectors(a: Actor, f: { from?: string; to?: string }) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          user_id: string;
          name: string;
          payments: number;
          total: string;
          cash: string;
        }>(sql`
          select p.recorded_by as user_id, u.display_name as name, count(*)::int as payments, sum(p.amount_minor)::bigint as total,
            coalesce(sum(p.amount_minor) filter (where p.method = 'cash'), 0)::bigint as cash
          from fee_payments p join users u on u.id = p.recorded_by
          where true ${f.from ? sql`and p.received_on >= ${f.from}::date` : sql``} ${f.to ? sql`and p.received_on <= ${f.to}::date` : sql``}
          group by 1, 2 order by 4 desc`)
      ).rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        payments: x.payments,
        totalMinor: Number(x.total),
        cashMinor: Number(x.cash),
      })),
    );
  }

  /** Everything needed to print a payment receipt. */
  receipt(a: Actor, paymentId: string) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{
          id: string;
          amount: number;
          received_on: string;
          method: string;
          reference: string | null;
          collector: string;
          title: string;
          student: string;
          balance: number;
          receipt_no: number;
          legal: string;
          display: string | null;
          address: string | null;
          phone: string | null;
        }>(sql`
        select p.id, p.amount_minor as amount, p.received_on::text, p.method, p.reference, cu.display_name as collector, v.title, su.display_name as student,
          b.balance_minor as balance, rc.receipt_no, i.legal_name as legal, s.display_name as display, s.address, s.phone
        from fee_payments p join fee_vouchers v on v.id = p.voucher_id join fee_voucher_balances b on b.id = v.id
        join fee_receipts rc on rc.id = p.receipt_id
        join users su on su.id = v.student_user_id join users cu on cu.id = p.recorded_by join institutions i on i.id = p.institution_id
        left join institution_settings s on s.institution_id = p.institution_id where p.id = ${paymentId}`)
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      return {
        id: r.id,
        amountMinor: r.amount,
        receivedOn: r.received_on,
        method: r.method,
        reference: r.reference,
        collector: r.collector,
        voucherTitle: r.title,
        student: r.student,
        balanceMinor: r.balance,
        receiptNo: r.receipt_no,
        school: { name: r.display ?? r.legal, address: r.address, phone: r.phone },
      };
    });
  }
}
