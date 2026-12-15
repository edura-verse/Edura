import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { pctBig } from '../../../platform/money/pct.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { addMonths, endOfMonth } from '../../reports/domain/range.js';
import { orgRun } from './org-run.js';

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);

/** Database errors raised by the franchise guards (migration 0059) as API errors. */
function mapGuard(e: unknown): never {
  const code = (e as { cause?: { code?: string } }).cause?.code;
  if (code === 'EDU21') throw new AppError('FRANCHISE_INVOICE_VOID');
  if (code === 'EDU22') throw new AppError('FRANCHISE_OVERPAYMENT');
  if (code === 'EDU23') throw new AppError('FRANCHISE_HAS_PAYMENTS');
  throw e;
}

/** What an invoice is made of, worked out from real collections. Nothing is assumed: the rates are the agreement's. */
export function invoiceAmounts(
  basis: { collectedMinor: number; students: number },
  a: { royaltyBps: number; perStudentMinor: number },
) {
  const royaltyMinor = Number(pctBig(BigInt(basis.collectedMinor), a.royaltyBps));
  const studentFeeMinor = basis.students * a.perStudentMinor;
  return { royaltyMinor, studentFeeMinor, totalMinor: royaltyMinor + studentFeeMinor };
}

/** The date an invoice for `period` falls due: the agreement's billing day in the following month. */
export const dueOn = (period: string, billingDay: number) =>
  `${addMonths(`${period}-01`, 1).slice(0, 8)}${String(billingDay).padStart(2, '0')}`;

const status = (r: { void: boolean; total: number; adj: number; paid: number }) =>
  r.void ? 'void' : r.total + r.adj - r.paid <= 0 ? 'paid' : r.paid > 0 ? 'part_paid' : 'open';

@Injectable()
export class FranchiseService {
  constructor(@Inject(Db) private readonly db: Db) {}

  // ── Agreements ─────────────────────────────────────────────────────────────────────────
  agreements(a: Actor) {
    return orgRun(this.db, a, async (tx) => ({
      institutes: (
        await tx.execute<Row>(
          sql`select id, legal_name as name from institutions where organization_id = current_org_id() order by created_at`,
        )
      ).rows,
      agreements: (
        await tx.execute<Row>(sql`
          select g.id, g.institution_id as "institutionId", n.legal_name as institute, g.royalty_bps as "royaltyBps",
            g.per_student_minor as "perStudentMinor", g.billing_day as "billingDay", g.starts_on::text as "startsOn",
            g.ends_on::text as "endsOn", g.active
          from franchise_agreements g join institutions n on n.id = g.institution_id
          order by g.active desc, n.legal_name, g.starts_on desc`)
      ).rows,
    }));
  }

  createAgreement(
    a: Actor,
    i: {
      institutionId: string;
      royaltyBps: number;
      perStudentMinor: number;
      billingDay: number;
      startsOn: string;
      endsOn?: string;
    },
  ) {
    return orgRun(this.db, a, async (tx) => {
      const ok = await tx.execute(
        sql`select 1 from institutions where id = ${i.institutionId} and organization_id = current_org_id()`,
      );
      if (!ok.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      try {
        const r = await tx.execute<{ id: string }>(sql`
          insert into franchise_agreements (institution_id, royalty_bps, per_student_minor, billing_day, starts_on, ends_on, created_by)
          values (${i.institutionId}, ${i.royaltyBps}, ${i.perStudentMinor}, ${i.billingDay}, ${i.startsOn}::date, ${i.endsOn ?? null}::date, ${a.userId}) returning id`);
        const id = r.rows[0]?.id as string;
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'franchise.agreement_created',
          entityType: 'franchise_agreement',
          entityId: id,
          meta: {
            institutionId: i.institutionId,
            royaltyBps: i.royaltyBps,
            perStudentMinor: i.perStudentMinor,
          },
        });
        return { id };
      } catch (e) {
        if (
          (e as { cause?: { constraint?: string } }).cause?.constraint ===
          'franchise_agreements_one_active'
        )
          throw new AppError('RESOURCE_CONFLICT');
        throw e;
      }
    });
  }

  /** New terms or an end date apply to invoices not yet issued; issued invoices keep the rates they were made with. */
  updateAgreement(
    a: Actor,
    id: string,
    i: {
      royaltyBps?: number;
      perStudentMinor?: number;
      billingDay?: number;
      endsOn?: string | null;
      active?: boolean;
    },
  ) {
    return orgRun(this.db, a, async (tx) => {
      const g = (
        await tx.execute<{ royalty_bps: number; per_student_minor: number }>(
          sql`select royalty_bps, per_student_minor from franchise_agreements where id = ${id} for update`,
        )
      ).rows[0];
      if (!g) throw new AppError('RESOURCE_NOT_FOUND');
      try {
        await tx.execute(sql`
          update franchise_agreements set
            royalty_bps = ${i.royaltyBps ?? g.royalty_bps}, per_student_minor = ${i.perStudentMinor ?? g.per_student_minor},
            billing_day = coalesce(${i.billingDay ?? null}, billing_day),
            ends_on = ${i.endsOn === undefined ? sql`ends_on` : sql`${i.endsOn}::date`},
            active = coalesce(${i.active ?? null}, active)
          where id = ${id}`);
      } catch (e) {
        if (
          (e as { cause?: { constraint?: string } }).cause?.constraint ===
          'franchise_agreements_one_active'
        )
          throw new AppError('RESOURCE_CONFLICT');
        throw e;
      }
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'franchise.agreement_updated',
        entityType: 'franchise_agreement',
        entityId: id,
        meta: i as Record<string, unknown>,
      });
    });
  }

  // ── Invoices ───────────────────────────────────────────────────────────────────────────
  private async period(tx: Tx, agreementId: string, period: string) {
    const g = (
      await tx.execute<{
        institution_id: string;
        royalty_bps: number;
        per_student_minor: number;
        billing_day: number;
        starts_on: string;
        ends_on: string | null;
      }>(sql`
        select institution_id, royalty_bps, per_student_minor, billing_day, starts_on::text, ends_on::text from franchise_agreements where id = ${agreementId}`)
    ).rows[0];
    if (!g) throw new AppError('RESOURCE_NOT_FOUND');
    const from = `${period}-01`;
    const to = endOfMonth(from);
    const today = await todayFor(tx);
    // Only a finished month is billed: a month in progress would bill a partial collection.
    if (to >= today) throw invalid('period', 'only a month that has ended can be billed');
    if (to < g.starts_on || (g.ends_on && from > g.ends_on))
      throw invalid('period', 'outside the agreement dates');
    const b = (
      await tx.execute<{ o_collected: string; o_students: string }>(
        sql`select * from org_franchise_basis(current_org_id(), ${g.institution_id}, ${from}::date, ${to}::date)`,
      )
    ).rows[0];
    // org_franchise_basis moves the tenant and puts it back; make sure of it.
    const basis = { collectedMinor: n(b?.o_collected), students: n(b?.o_students) };
    return {
      g,
      from,
      to,
      basis,
      ...invoiceAmounts(basis, { royaltyBps: g.royalty_bps, perStudentMinor: g.per_student_minor }),
      today,
    };
  }

  /** What an invoice would be, without issuing it. */
  preview(a: Actor, agreementId: string, period: string) {
    return orgRun(this.db, a, async (tx) => {
      const p = await this.period(tx, agreementId, period);
      return {
        period,
        from: p.from,
        to: p.to,
        collectedMinor: p.basis.collectedMinor,
        activeStudents: p.basis.students,
        royaltyBps: p.g.royalty_bps,
        perStudentMinor: p.g.per_student_minor,
        royaltyMinor: p.royaltyMinor,
        studentFeeMinor: p.studentFeeMinor,
        totalMinor: p.totalMinor,
        dueOn: dueOn(period, p.g.billing_day),
      };
    });
  }

  issue(a: Actor, i: { agreementId: string; period: string }) {
    return orgRun(this.db, a, async (tx) => {
      // One invoice per agreement and month, even with two requests at once: this lock queues them and the
      // unique index (voided invoices excepted) refuses the second.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`franchise:${i.agreementId}:${i.period}`}, 0))`,
      );
      const p = await this.period(tx, i.agreementId, i.period);
      const exists = await tx.execute(
        sql`select 1 from franchise_invoices where agreement_id = ${i.agreementId} and period = ${i.period} and voided_at is null`,
      );
      if (exists.rows.length) throw new AppError('FRANCHISE_INVOICE_EXISTS');
      const seq =
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int + 1 as n from franchise_invoices where period = ${i.period}`,
          )
        ).rows[0]?.n ?? 1;
      const invoiceNo = `FR-${i.period.replace('-', '')}-${String(seq).padStart(3, '0')}`;
      const due = dueOn(i.period, p.g.billing_day);
      const r = await tx.execute<{ id: string }>(sql`
        insert into franchise_invoices (agreement_id, institution_id, invoice_no, period, collected_minor, active_students, royalty_bps, per_student_minor, royalty_minor, student_fee_minor, total_minor, due_on, issued_by)
        values (${i.agreementId}, ${p.g.institution_id}, ${invoiceNo}, ${i.period}, ${p.basis.collectedMinor}, ${p.basis.students}, ${p.g.royalty_bps}, ${p.g.per_student_minor},
          ${p.royaltyMinor}, ${p.studentFeeMinor}, ${p.totalMinor}, ${due < p.today ? p.today : due}::date, ${a.userId}) returning id`);
      const id = r.rows[0]?.id as string;
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'franchise.invoice_issued',
        entityType: 'franchise_invoice',
        entityId: id,
        meta: {
          invoiceNo,
          institutionId: p.g.institution_id,
          period: i.period,
          totalMinor: p.totalMinor,
        },
      });
      return { id, invoiceNo, totalMinor: p.totalMinor };
    });
  }

  private static readonly LINE = sql`
    i.id, i.invoice_no as "invoiceNo", i.institution_id as "institutionId", n.legal_name as institute, i.period, i.due_on::text as "dueOn",
    i.collected_minor as "collectedMinor", i.active_students as "activeStudents", i.royalty_bps as "royaltyBps", i.per_student_minor as "perStudentMinor",
    i.royalty_minor as "royaltyMinor", i.student_fee_minor as "studentFeeMinor", i.total_minor as "totalMinor", i.issued_at as "issuedAt",
    i.voided_at is not null as void, i.void_reason as "voidReason",
    coalesce((select sum(x.amount_minor) from franchise_adjustments x where x.invoice_id = i.id), 0)::bigint as adj,
    coalesce((select sum(p.amount_minor) from franchise_payments p where p.invoice_id = i.id), 0)::bigint as paid`;

  private shape(x: Row) {
    const adj = n(x.adj);
    const paid = n(x.paid);
    const total = n(x.totalMinor);
    const st = status({ void: Boolean(x.void), total, adj, paid });
    return {
      ...x,
      totalMinor: total,
      void: undefined,
      adj: undefined,
      paid: undefined,
      adjustmentsMinor: adj,
      paidMinor: paid,
      owedMinor: x.void ? 0 : Math.max(total + adj - paid, 0),
      status: st,
    };
  }

  invoices(a: Actor, f: { institutionId?: string; status?: string }) {
    return orgRun(this.db, a, async (tx) => {
      const rows = (
        await tx.execute<Row>(sql`
          select ${FranchiseService.LINE} from franchise_invoices i join institutions n on n.id = i.institution_id
          where true ${f.institutionId ? sql`and i.institution_id = ${f.institutionId}` : sql``}
          order by i.period desc, n.legal_name limit 500`)
      ).rows.map((x) => this.shape(x));
      const list = f.status ? rows.filter((r) => r.status === f.status) : rows;
      const out = { invoiced: 0, adjustments: 0, paid: 0, owed: 0 };
      for (const r of rows) {
        if (r.status === 'void') continue;
        out.invoiced += n(r.totalMinor);
        out.adjustments += r.adjustmentsMinor;
        out.paid += r.paidMinor;
        out.owed += r.owedMinor;
      }
      return { invoices: list, totals: out };
    });
  }

  invoice(a: Actor, id: string) {
    return orgRun(this.db, a, async (tx) => {
      const x = (
        await tx.execute<Row>(
          sql`select ${FranchiseService.LINE} from franchise_invoices i join institutions n on n.id = i.institution_id where i.id = ${id}`,
        )
      ).rows[0];
      if (!x) throw new AppError('RESOURCE_NOT_FOUND');
      const adjustments = (
        await tx.execute<Row>(
          sql`select id, amount_minor as "amountMinor", reason, created_at as "createdAt" from franchise_adjustments where invoice_id = ${id} order by created_at`,
        )
      ).rows;
      const payments = (
        await tx.execute<Row>(
          sql`select id, amount_minor as "amountMinor", received_on::text as "receivedOn", method, reference, recorded_at as "recordedAt" from franchise_payments where invoice_id = ${id} order by recorded_at`,
        )
      ).rows;
      return { ...this.shape(x), adjustments, payments };
    });
  }

  /** Money received from the institute. A repeated `idempotencyKey` returns the first payment instead of a second. */
  pay(
    a: Actor,
    id: string,
    i: {
      amountMinor: number;
      receivedOn: string;
      method: string;
      reference?: string;
      idempotencyKey?: string;
    },
  ) {
    return orgRun(this.db, a, async (tx) => {
      try {
        const r = await tx.execute<{ id: string }>(sql`
          insert into franchise_payments (invoice_id, amount_minor, received_on, method, reference, idempotency_key, recorded_by)
          values (${id}, ${i.amountMinor}, ${i.receivedOn}::date, ${i.method}, ${i.reference ?? null}, ${i.idempotencyKey ?? null}, ${a.userId})
          on conflict (organization_id, idempotency_key) do nothing returning id`);
        if (!r.rows.length) {
          const first = await tx.execute<{ id: string }>(
            sql`select id from franchise_payments where idempotency_key = ${i.idempotencyKey}`,
          );
          return { id: first.rows[0]?.id as string, repeated: true };
        }
        const pid = r.rows[0]?.id as string;
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'franchise.payment_recorded',
          entityType: 'franchise_invoice',
          entityId: id,
          meta: { amountMinor: i.amountMinor, method: i.method },
        });
        return { id: pid, repeated: false };
      } catch (e) {
        if ((e as { cause?: { code?: string } }).cause?.code === '23503')
          throw new AppError('RESOURCE_NOT_FOUND');
        return mapGuard(e);
      }
    });
  }

  adjust(
    a: Actor,
    id: string,
    i: { amountMinor: number; reason: string; idempotencyKey?: string },
  ) {
    return orgRun(this.db, a, async (tx) => {
      try {
        const r = await tx.execute<{ id: string }>(sql`
          insert into franchise_adjustments (invoice_id, amount_minor, reason, idempotency_key, created_by)
          values (${id}, ${i.amountMinor}, ${i.reason}, ${i.idempotencyKey ?? null}, ${a.userId})
          on conflict (organization_id, idempotency_key) do nothing returning id`);
        if (!r.rows.length) {
          const first = await tx.execute<{ id: string }>(
            sql`select id from franchise_adjustments where idempotency_key = ${i.idempotencyKey}`,
          );
          return { id: first.rows[0]?.id as string, repeated: true };
        }
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'franchise.adjustment_recorded',
          entityType: 'franchise_invoice',
          entityId: id,
          meta: { amountMinor: i.amountMinor, reason: i.reason },
        });
        return { id: r.rows[0]?.id as string, repeated: false };
      } catch (e) {
        if ((e as { cause?: { code?: string } }).cause?.code === '23503')
          throw new AppError('RESOURCE_NOT_FOUND');
        return mapGuard(e);
      }
    });
  }

  /** Voids an invoice nobody has paid, so the month can be billed again. */
  void(a: Actor, id: string, reason: string) {
    return orgRun(this.db, a, async (tx) => {
      try {
        const r = await tx.execute(
          sql`update franchise_invoices set voided_at = now(), voided_by = ${a.userId}, void_reason = ${reason} where id = ${id} returning id`,
        );
        if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      } catch (e) {
        if (e instanceof AppError) throw e;
        return mapGuard(e);
      }
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'franchise.invoice_voided',
        entityType: 'franchise_invoice',
        entityId: id,
        meta: { reason },
      });
    });
  }
}
