import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { isApprovalRequired, requestApproval } from '../../../platform/approvals/engine.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope, pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { buildSchedule } from '../domain/loans.js';
import { pkr } from '../domain/money.js';
import { addMonths, PERIOD_RE } from '../domain/period.js';
import { loanChangeApproved } from './approval-hooks.js';

const needCampus = (a: Actor): string => {
  if ('campusId' in a.campus) return a.campus.campusId;
  throw new AppError('CAMPUS_NOT_SELECTED');
};

/** Loans and advances: a schedule recovered through payroll; skipping a month or settling early needs approval. */
@Injectable()
export class PayrollLoansService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(a: Actor, f: { userId?: string; status?: string } = {}) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<Record<string, unknown>>(sql`
          select l.id, l.user_id, u.display_name as name, l.kind, l.label, l.principal_minor, l.installments, l.start_period, l.status,
            l.campus_id, l.created_at::text,
            coalesce((select sum(i.amount_minor) from staff_loan_installments i where i.loan_id = l.id and i.status = 'scheduled'), 0)::bigint::text as outstanding,
            (select min(i.period) from staff_loan_installments i where i.loan_id = l.id and i.status = 'scheduled') as next_due,
            exists (select 1 from staff_loan_events e where e.loan_id = l.id and e.status = 'pending') as change_pending
          from staff_loans l join users u on u.id = l.user_id
          where true ${f.userId ? sql`and l.user_id = ${f.userId}` : sql``} ${f.status ? sql`and l.status = ${f.status}` : sql``}
          order by (l.status = 'active') desc, l.created_at desc limit 300`)
      ).rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        name: r.name,
        kind: r.kind,
        label: r.label,
        principalMinor: r.principal_minor,
        installments: r.installments,
        startPeriod: r.start_period,
        status: r.status,
        campusId: r.campus_id,
        createdAt: r.created_at,
        outstandingMinor: Number(r.outstanding),
        nextDue: r.next_due,
        changePending: r.change_pending,
      })),
    );
  }

  get(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [l] = (
        await tx.execute<
          Record<string, unknown>
        >(sql`select l.id, l.user_id, u.display_name as name, l.kind, l.label, l.principal_minor,
          l.installments, l.start_period, l.status, l.reason, l.created_at::text
          from staff_loans l join users u on u.id = l.user_id where l.id = ${id}`)
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      const schedule = (
        await tx.execute<Record<string, unknown>>(
          sql`select id, seq, period, amount_minor, status, deducted_run_id from staff_loan_installments where loan_id = ${id} order by seq`,
        )
      ).rows;
      const events = (
        await tx.execute<
          Record<string, unknown>
        >(sql`select e.id, e.kind, e.status, e.payload, e.reason, e.decided_note, e.created_at::text, e.decided_at::text, u.display_name as requested_by
          from staff_loan_events e join users u on u.id = e.requested_by where e.loan_id = ${id} order by e.created_at desc`)
      ).rows;
      return {
        id: l.id,
        userId: l.user_id,
        name: l.name,
        kind: l.kind,
        label: l.label,
        principalMinor: l.principal_minor,
        installments: l.installments,
        startPeriod: l.start_period,
        status: l.status,
        reason: l.reason,
        createdAt: l.created_at,
        schedule: schedule.map((i) => ({
          id: i.id,
          seq: i.seq,
          period: i.period,
          amountMinor: i.amount_minor,
          status: i.status,
          deductedRunId: i.deducted_run_id,
        })),
        events: events.map((e) => ({
          id: e.id,
          kind: e.kind,
          status: e.status,
          payload: e.payload,
          reason: e.reason,
          decidedNote: e.decided_note,
          requestedBy: e.requested_by,
          createdAt: e.created_at,
          decidedAt: e.decided_at,
        })),
      };
    });
  }

  async create(
    a: Actor,
    input: {
      userId: string;
      kind: 'loan' | 'advance';
      label: string;
      principalMinor: number;
      installments: number;
      startPeriod: string;
      reason?: string;
      idempotencyKey: string;
    },
  ): Promise<{ id: string; replayed: boolean }> {
    const campusId = needCampus(a);
    const byKey = () =>
      this.tenant(
        a,
        async (tx) =>
          (
            await tx.execute<{ id: string }>(
              sql`select id from staff_loans where idempotency_key = ${input.idempotencyKey}`,
            )
          ).rows[0]?.id,
      );
    try {
      return await this.tenant(a, async (tx) => {
        const again = (
          await tx.execute<{ id: string }>(
            sql`select id from staff_loans where idempotency_key = ${input.idempotencyKey}`,
          )
        ).rows[0];
        if (again) return { id: again.id, replayed: true };
        const [paid] = (
          await tx.execute<{
            id: string;
          }>(sql`select p.id from staff_salary_profiles p join memberships m on m.user_id = p.user_id and m.institution_id = p.institution_id
            where p.user_id = ${input.userId} and p.campus_id = ${campusId} and ${memberInScope('m')} limit 1`)
        ).rows;
        if (!paid) throw new AppError('RESOURCE_NOT_FOUND');
        const plan = buildSchedule(input.principalMinor, input.installments, input.startPeriod);
        const [loan] = (
          await tx.execute<{ id: string }>(sql`insert into staff_loans
            (institution_id, campus_id, user_id, kind, label, principal_minor, installments, start_period, reason, idempotency_key, created_by)
            values (${a.institutionId}, ${campusId}, ${input.userId}, ${input.kind}, ${input.label}, ${input.principalMinor}, ${input.installments},
              ${input.startPeriod}, ${input.reason ?? null}, ${input.idempotencyKey}, ${a.userId}) returning id`)
        ).rows;
        for (const i of plan)
          await tx.execute(sql`insert into staff_loan_installments (institution_id, campus_id, loan_id, seq, period, amount_minor)
            values (${a.institutionId}, ${campusId}, ${loan?.id}, ${i.seq}, ${i.period}, ${i.amountMinor})`);
        await this.audit(tx, a, 'payroll.loan_created', 'staff_loan', loan?.id, {
          kind: input.kind,
          installments: input.installments,
        });
        return { id: loan?.id as string, replayed: false };
      });
    } catch (e) {
      if (pgConstraint(e) === 'staff_loans_idempotency_key') {
        const id = await byKey();
        if (id) return { id, replayed: true };
      }
      throw e;
    }
  }

  /** Only a loan nothing has been taken from yet can be cancelled outright. */
  cancel(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [l] = (
        await tx.execute<{ status: string }>(
          sql`select status from staff_loans where id = ${id} for update`,
        )
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      const [d] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from staff_loan_installments where loan_id = ${id} and status = 'deducted'`,
        )
      ).rows;
      if (l.status !== 'active' || (d?.n ?? 0) > 0) throw new AppError('PAYROLL_LOAN_STATE');
      await tx.execute(
        sql`update staff_loan_installments set status = 'skipped' where loan_id = ${id} and status = 'scheduled'`,
      );
      await tx.execute(sql`update staff_loans set status = 'cancelled' where id = ${id}`);
      await this.audit(tx, a, 'payroll.loan_cancelled', 'staff_loan', id, {});
    });
  }

  /** Asks to skip one month's installment. It is added at the end and takes effect when approved. */
  requestSkip(a: Actor, loanId: string, input: { installmentId: string; reason: string }) {
    return this.request(
      a,
      loanId,
      'skip',
      { installmentId: input.installmentId },
      input.reason,
      async (tx) => {
        const [i] = (
          await tx.execute<{ amount_minor: number; period: string }>(
            sql`select amount_minor, period from staff_loan_installments where id = ${input.installmentId} and loan_id = ${loanId} and status = 'scheduled'`,
          )
        ).rows;
        if (!i) throw new AppError('PAYROLL_LOAN_STATE');
        return { amountMinor: i.amount_minor, text: `Skip the ${i.period} installment` };
      },
    );
  }

  /** Asks to settle early: the rest is deducted in one go in `period`, or paid in cash. */
  requestSettle(
    a: Actor,
    loanId: string,
    input: {
      mode: 'deduct' | 'cash';
      period?: string;
      method?: string;
      reference?: string;
      paidOn?: string;
      reason: string;
    },
  ) {
    if (input.mode === 'deduct' && !(input.period && PERIOD_RE.test(input.period)))
      throw new AppError('VALIDATION_FAILED', [
        { path: 'period', message: 'Choose the month to deduct the rest in' },
      ]);
    return this.request(
      a,
      loanId,
      'settle',
      {
        mode: input.mode,
        period: input.period,
        method: input.method,
        reference: input.reference,
        paidOn: input.paidOn,
      },
      input.reason,
      async (tx) => {
        const [r] = (
          await tx.execute<{ s: string }>(
            sql`select coalesce(sum(amount_minor), 0)::text as s from staff_loan_installments where loan_id = ${loanId} and status = 'scheduled'`,
          )
        ).rows;
        const rest = Number(r?.s ?? 0);
        if (!rest) throw new AppError('PAYROLL_LOAN_STATE');
        return {
          amountMinor: rest,
          text: `Settle ${pkr(rest)} early (${input.mode === 'cash' ? 'paid in cash' : `deducted in ${input.period}`})`,
        };
      },
    );
  }

  private request(
    a: Actor,
    loanId: string,
    kind: 'skip' | 'settle',
    payload: Record<string, unknown>,
    reason: string,
    prepare: (tx: Tx) => Promise<{ amountMinor: number; text: string }>,
  ) {
    return this.tenant(a, async (tx) => {
      const [l] = (
        await tx.execute<{ status: string; name: string; campus_id: string }>(
          sql`select l.status, l.campus_id, u.display_name as name from staff_loans l join users u on u.id = l.user_id where l.id = ${loanId} for update of l`,
        )
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      if (l.status !== 'active') throw new AppError('PAYROLL_LOAN_STATE');
      const [p] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from staff_loan_events where loan_id = ${loanId} and status = 'pending'`,
        )
      ).rows;
      if ((p?.n ?? 0) > 0) throw new AppError('PAYROLL_LOAN_STATE');
      const prep = await prepare(tx);
      const [e] = (
        await tx.execute<{
          id: string;
        }>(sql`insert into staff_loan_events (institution_id, campus_id, loan_id, kind, payload, reason, requested_by)
          values (${a.institutionId}, ${l.campus_id}, ${loanId}, ${kind}, ${JSON.stringify(payload)}::jsonb, ${reason}, ${a.userId}) returning id`)
      ).rows;
      if (await isApprovalRequired(tx, 'payroll_loan_change')) {
        await requestApproval(tx, a, {
          kind: 'payroll_loan_change',
          subjectId: e?.id as string,
          summary: `${l.name}: ${prep.text}`,
          amountMinor: prep.amountMinor,
          campusId: l.campus_id,
        });
      } else await loanChangeApproved(tx, a.institutionId, e?.id as string, a.userId);
      await this.audit(tx, a, 'payroll.loan_change_requested', 'staff_loan', loanId, {
        kind,
        reason,
      });
      return { id: e?.id as string };
    });
  }
}
