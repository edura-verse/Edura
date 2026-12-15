import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { isApprovalRequired, requestApproval } from '../../../platform/approvals/engine.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { buildXlsx } from '../../../platform/export/xlsx.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { MAX_MINOR } from '../../fees/application/late-fees.js';
import { usableLogo } from '../../letters/application/letter-pdf.js';
import { adjustmentNet, calculateSlip, type Slip, totals } from '../domain/calc.js';
import { pkr } from '../domain/money.js';
import { addMonths, daysInMonth, firstDay, lastDay, PERIOD_RE } from '../domain/period.js';
import { runApproved } from './approval-hooks.js';
import { PayrollConfigService } from './config.service.js';
import { csvFile, rupees } from './exports.js';
import { maskIban } from './iban.js';
import {
  activeStaff,
  attendanceCounts,
  loansDue,
  profilesInForce,
  structureComponents,
  taxTableFor,
  withOverrides,
} from './payroll-data.js';
import { type PayslipDoc, renderPayslips } from './payslip-pdf.js';
import { PayrollPorts } from './ports.js';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
export const periodLabel = (p: string) => `${MONTHS[Number(p.slice(5)) - 1]} ${p.slice(0, 4)}`;

export type RunStatus = 'draft' | 'submitted' | 'approved' | 'paid' | 'discarded';
type RunRow = {
  id: string;
  campus_id: string;
  kind: 'regular' | 'adjustment';
  period: string;
  adjusts_run_id: string | null;
  status: RunStatus;
  locked_at: string | null;
  calculated_at: string | null;
  staff_count: number;
  net_minor: string;
};

const needCampus = (a: Actor): string => {
  if ('campusId' in a.campus) return a.campus.campusId;
  throw new AppError('CAMPUS_NOT_SELECTED');
};
const ids = (list: string[]) =>
  sql.join(
    list.map((x) => sql`${x}::uuid`),
    sql`, `,
  );

/** Payroll runs: calculate, review, submit, lock on approval, pay, correct by adjustment run. */
@Injectable()
export class PayrollRunsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(PayrollPorts) private readonly ports: PayrollPorts,
    @Inject(PayrollConfigService) private readonly config: PayrollConfigService,
  ) {
    super(db);
  }

  // ── Reading ────────────────────────────────────────────────────────────
  list(a: Actor, f: { period?: string; status?: string; kind?: string } = {}) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<Record<string, unknown>>(sql`
          select r.id, r.campus_id, c.name as campus_name, r.kind, r.period, r.adjusts_run_id, r.status, r.staff_count,
            r.gross_minor::text, r.deductions_minor::text, r.net_minor::text, r.tax_minor::text,
            r.created_at::text, r.submitted_at::text, r.approved_at::text, r.paid_at::text, r.rejected_reason
          from payroll_runs r join campuses c on c.id = r.campus_id and c.institution_id = r.institution_id
          where r.status <> 'discarded'
            ${f.period ? sql`and r.period = ${f.period}` : sql``}
            ${f.status ? sql`and r.status = ${f.status}` : sql``}
            ${f.kind ? sql`and r.kind = ${f.kind}` : sql``}
          order by r.period desc, r.created_at desc limit 200`)
      ).rows.map((r) => ({
        id: r.id,
        campusId: r.campus_id,
        campusName: r.campus_name,
        kind: r.kind,
        period: r.period,
        adjustsRunId: r.adjusts_run_id,
        status: r.status,
        staffCount: r.staff_count,
        grossMinor: Number(r.gross_minor),
        deductionsMinor: Number(r.deductions_minor),
        netMinor: Number(r.net_minor),
        taxMinor: Number(r.tax_minor),
        createdAt: r.created_at,
        submittedAt: r.submitted_at,
        approvedAt: r.approved_at,
        paidAt: r.paid_at,
        rejectedReason: r.rejected_reason,
      })),
    );
  }

  get(a: Actor, runId: string) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<Record<string, unknown>>(sql`
          select r.id, r.campus_id, c.name as campus_name, r.kind, r.period, r.adjusts_run_id, r.status, r.note,
            r.staff_count, r.gross_minor::text, r.deductions_minor::text, r.net_minor::text, r.tax_minor::text,
            r.created_at::text, r.calculated_at::text, r.submitted_at::text, r.approved_at::text, r.locked_at::text, r.paid_at::text,
            r.rejected_reason, r.approval_request_id, r.ledger_entry_ids, r.basis,
            (select count(*)::int from payroll_payments p where p.run_id = r.id) as payments
          from payroll_runs r join campuses c on c.id = r.campus_id and c.institution_id = r.institution_id
          where r.id = ${runId}`)
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      const slips = (
        await tx.execute<Record<string, unknown>>(sql`
          select s.id, s.user_id, s.name, s.employee_id, s.designation, s.department, s.basic_minor, s.gross_minor,
            s.deductions_minor, s.net_minor, s.tax_minor, s.warnings, s.iban is not null as has_account,
            p.paid_on::text as paid_on, p.method, p.reference,
            prev.net_minor as prev_net, prev.basic_minor as prev_basic
          from payroll_slips s left join payroll_payments p on p.slip_id = s.id
          left join lateral (
            select ps.net_minor, ps.basic_minor from payroll_slips ps join payroll_runs pr on pr.id = ps.run_id
            where ps.user_id = s.user_id and pr.kind = 'regular' and pr.period < ${r.period as string}
              and pr.status in ('approved', 'paid') order by pr.period desc limit 1) prev on true
          where s.run_id = ${runId} order by s.name`)
      ).rows;
      return {
        id: r.id,
        campusId: r.campus_id,
        campusName: r.campus_name,
        kind: r.kind,
        period: r.period,
        periodLabel: periodLabel(r.period as string),
        adjustsRunId: r.adjusts_run_id,
        status: r.status,
        note: r.note,
        staffCount: r.staff_count,
        grossMinor: Number(r.gross_minor),
        deductionsMinor: Number(r.deductions_minor),
        netMinor: Number(r.net_minor),
        taxMinor: Number(r.tax_minor),
        createdAt: r.created_at,
        calculatedAt: r.calculated_at,
        submittedAt: r.submitted_at,
        approvedAt: r.approved_at,
        lockedAt: r.locked_at,
        paidAt: r.paid_at,
        rejectedReason: r.rejected_reason,
        approvalRequestId: r.approval_request_id,
        ledgerEntryIds: r.ledger_entry_ids,
        basis: r.basis,
        paymentsMade: r.payments,
        slips: slips.map((s) => ({
          id: s.id,
          userId: s.user_id,
          name: s.name,
          employeeId: s.employee_id,
          designation: s.designation,
          department: s.department,
          basicMinor: s.basic_minor,
          grossMinor: s.gross_minor,
          deductionsMinor: s.deductions_minor,
          netMinor: s.net_minor,
          taxMinor: s.tax_minor,
          warnings: s.warnings,
          hasAccount: s.has_account,
          paidOn: s.paid_on,
          method: s.method,
          reference: s.reference,
          // Review aids: what they were paid last time, and whether the basic moved.
          previousNetMinor: s.prev_net ?? null,
          basicChanged: s.prev_basic != null && s.prev_basic !== s.basic_minor,
        })),
      };
    });
  }

  slip(a: Actor, runId: string, slipId: string) {
    return this.tenant(a, (tx) => this.slipDetail(tx, a, { slipId, runId }));
  }

  private async slipDetail(
    tx: Tx,
    a: Actor,
    w: { slipId: string; runId?: string; userId?: string },
  ) {
    const [s] = (
      await tx.execute<Record<string, unknown>>(sql`
        select s.id, s.run_id, s.user_id, s.name, s.employee_id, s.designation, s.department, s.bank_name, s.iban,
          s.basic_minor, s.gross_minor, s.deductions_minor, s.net_minor, s.taxable_minor, s.tax_minor, s.warnings,
          r.period, r.kind, r.status, r.adjusts_run_id, c.name as campus_name, ar.period as adjusts_period,
          p.paid_on::text as paid_on, p.method, p.reference
        from payroll_slips s join payroll_runs r on r.id = s.run_id
        join campuses c on c.id = r.campus_id and c.institution_id = r.institution_id
        left join payroll_runs ar on ar.id = r.adjusts_run_id
        left join payroll_payments p on p.slip_id = s.id
        where s.id = ${w.slipId}
          ${w.runId ? sql`and s.run_id = ${w.runId}` : sql``}
          ${w.userId ? sql`and s.user_id = ${w.userId} and r.status in ('approved', 'paid')` : sql``}`)
    ).rows;
    if (!s) throw new AppError('RESOURCE_NOT_FOUND');
    const lines = (
      await tx.execute<Record<string, unknown>>(sql`
        select id, kind, calc, label, amount_minor, units::text, rate_minor, taxable, explanation, position
        from payroll_lines where slip_id = ${w.slipId} order by kind desc, position, label`)
    ).rows;
    return {
      id: s.id,
      runId: s.run_id,
      userId: s.user_id,
      name: s.name,
      employeeId: s.employee_id,
      designation: s.designation,
      department: s.department,
      campusName: s.campus_name,
      bankName: s.bank_name,
      ibanMasked: maskIban(
        this.box.openPii(s.iban as string | null, a.institutionId, s.user_id as string),
      ),
      period: s.period,
      periodLabel: periodLabel(s.period as string),
      kind: s.kind,
      runStatus: s.status,
      adjustsPeriod: s.adjusts_period,
      basicMinor: s.basic_minor,
      grossMinor: s.gross_minor,
      deductionsMinor: s.deductions_minor,
      netMinor: s.net_minor,
      taxableMinor: s.taxable_minor,
      taxMinor: s.tax_minor,
      warnings: s.warnings,
      paid: s.paid_on ? { on: s.paid_on, method: s.method, reference: s.reference } : null,
      lines: lines.map((l) => ({
        id: l.id,
        kind: l.kind,
        calc: l.calc,
        label: l.label,
        amountMinor: l.amount_minor,
        units: l.units === null ? null : Number(l.units),
        rateMinor: l.rate_minor,
        taxable: l.taxable,
        explanation: l.explanation,
      })),
    };
  }

  // ── Creating and calculating ───────────────────────────────────────────
  async create(
    a: Actor,
    input: {
      period: string;
      kind?: 'regular' | 'adjustment';
      adjustsRunId?: string;
      note?: string;
      idempotencyKey: string;
    },
  ): Promise<{ id: string; replayed: boolean }> {
    const campusId = needCampus(a);
    const kind = input.kind ?? 'regular';
    const findByKey = () =>
      this.tenant(a, async (tx) => {
        const [r] = (
          await tx.execute<{ id: string }>(
            sql`select id from payroll_runs where idempotency_key = ${input.idempotencyKey}`,
          )
        ).rows;
        return r?.id;
      });
    try {
      return await this.tenant(a, async (tx) => {
        const [again] = (
          await tx.execute<{ id: string }>(
            sql`select id from payroll_runs where idempotency_key = ${input.idempotencyKey}`,
          )
        ).rows;
        if (again) return { id: again.id, replayed: true };
        let period = input.period;
        let adjusts: string | null = null;
        if (kind === 'adjustment') {
          const [o] = (
            await tx.execute<{
              id: string;
              period: string;
              status: string;
              kind: string;
              campus_id: string;
            }>(
              sql`select id, period, status, kind, campus_id from payroll_runs where id = ${input.adjustsRunId ?? null}`,
            )
          ).rows;
          if (!o) throw new AppError('RESOURCE_NOT_FOUND');
          if (o.campus_id !== campusId) throw new AppError('CAMPUS_NOT_ALLOWED');
          if (!['approved', 'paid'].includes(o.status))
            throw new AppError('PAYROLL_ADJUSTMENT_TARGET');
          period = o.period;
          adjusts = o.id;
        } else {
          const today = await todayFor(tx);
          if (period > addMonths(today.slice(0, 7), 1))
            throw new AppError('VALIDATION_FAILED', [
              { path: 'period', message: 'Payroll cannot be run more than a month ahead' },
            ]);
        }
        const [row] = (
          await tx.execute<{ id: string }>(sql`insert into payroll_runs
            (institution_id, campus_id, kind, period, adjusts_run_id, note, idempotency_key, created_by)
            values (${a.institutionId}, ${campusId}, ${kind}, ${period}, ${adjusts}, ${input.note ?? null},
              ${input.idempotencyKey}, ${a.userId}) returning id`)
        ).rows;
        const id = row?.id as string;
        if (kind === 'regular') await this.calculate(tx, a, id, campusId);
        await this.audit(tx, a, 'payroll.run_created', 'payroll_run', id, { period, kind });
        return { id, replayed: false };
      });
    } catch (e) {
      const c = pgConstraint(e);
      if (c === 'payroll_runs_idempotency_key') {
        const id = await findByKey();
        if (id) return { id, replayed: true };
      }
      if (c === 'payroll_runs_one_per_campus_month') {
        const id = await findByKey();
        if (id) return { id, replayed: true };
        throw new AppError('PAYROLL_RUN_EXISTS');
      }
      throw e;
    }
  }

  recalculate(a: Actor, runId: string) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (run.status !== 'draft')
        throw new AppError(run.locked_at ? 'PAYROLL_RUN_LOCKED' : 'PAYROLL_RUN_NOT_DRAFT');
      if (run.kind !== 'regular') throw new AppError('PAYROLL_RUN_NOT_DRAFT');
      await this.calculate(tx, a, runId, run.campus_id);
      await this.audit(tx, a, 'payroll.run_calculated', 'payroll_run', runId, {
        period: run.period,
      });
    });
  }

  private async lockRun(tx: Tx, runId: string): Promise<RunRow> {
    const [r] = (
      await tx.execute<RunRow>(sql`select id, campus_id, kind, period, adjusts_run_id, status, locked_at::text,
        calculated_at::text, staff_count, net_minor::text from payroll_runs where id = ${runId} for update`)
    ).rows;
    if (!r) throw new AppError('RESOURCE_NOT_FOUND');
    return r;
  }

  /** Who is paid by a campus in a month, and the figures. Replaces the draft's payslips with a fresh calculation. */
  private async calculate(tx: Tx, a: Actor, runId: string, campusId: string) {
    const [run] = (
      await tx.execute<{ period: string }>(sql`select period from payroll_runs where id = ${runId}`)
    ).rows;
    const period = run?.period as string;
    const from = firstDay(period);
    const to = lastDay(period);
    const days = daysInMonth(period);
    const settings = await this.config.readSettings(tx);
    const taxTable = await taxTableFor(tx, from, to);

    // Who is paid HERE: people whose profile in force is a profile of this campus. A person whose
    // newest profile belongs to another campus is that campus's, even though this campus cannot see it.
    const mine = await profilesInForce(tx, to);
    const global = await this.db.withTenant(
      { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
      (all) => profilesInForce(all, to),
    );
    const owner = new Map(global.map((g) => [g.row.userId, g.row.profileId]));
    const profiles = mine
      .filter((m) => m.campusId === campusId && owner.get(m.row.userId) === m.row.profileId)
      .map((m) => m.row);

    const userIds = profiles.map((p) => p.userId);
    const staff = await activeStaff(tx, userIds);
    const structures = await structureComponents(tx, [
      ...new Set(profiles.flatMap((p) => (p.structureId ? [p.structureId] : []))),
    ]);
    const attendance = await attendanceCounts(tx, userIds, from, to);
    const loans = await loansDue(tx, userIds, period);

    const excluded: { userId: string; name: string; reason: string }[] = [];
    const slips: { slip: Slip; profile: (typeof profiles)[number]; extra: string[] }[] = [];
    for (const p of profiles.sort((x, y) => x.userId.localeCompare(y.userId))) {
      const who = staff.get(p.userId);
      if (!who) continue; // archived or not an active member: not on payroll, nothing to explain
      const emp = await this.ports.hr.employmentStatus(tx, p.userId);
      const extra: string[] = [];
      if (emp.status === 'exited') {
        const settles = emp.finalSettlement && (emp.lastWorkingDay ?? emp.exitedOn ?? '') >= from;
        if (!settles) {
          excluded.push({ userId: p.userId, name: who.name, reason: 'Has left the organization' });
          continue;
        }
        extra.push('FINAL_SETTLEMENT');
      } else if (emp.status === 'notice' && emp.lastWorkingDay && emp.lastWorkingDay <= to) {
        extra.push('LEAVING_THIS_MONTH');
      }
      if (p.effectiveFrom >= from && p.effectiveFrom <= to && p.effectiveFrom > from)
        extra.push('PAY_CHANGED_THIS_MONTH');
      const att = attendance.get(p.userId);
      const slip = calculateSlip(
        { daysInMonth: days, dayDivisor: settings.dayDivisor, taxTable },
        {
          userId: p.userId,
          basicMinor: p.basicMinor,
          components: withOverrides(
            p.structureId ? (structures.get(p.structureId) ?? []) : [],
            p.overrides,
          ),
          absentDays: att?.absent ?? 0,
          lateMarks: att?.late ?? 0,
          unpaidLeaveDays: await this.ports.hr.unpaidLeaveDays(tx, p.userId, from, to),
          loans: loans.get(p.userId) ?? [],
        },
      );
      slips.push({ slip, profile: p, extra });
    }

    // Replace the draft's previous calculation (the guard trigger allows this only while it is a draft).
    await tx.execute(sql`delete from payroll_lines where run_id = ${runId}`);
    await tx.execute(sql`delete from payroll_slips where run_id = ${runId}`);
    for (const { slip, profile, extra } of slips) {
      const who = staff.get(slip.userId);
      const [row] = (
        await tx.execute<{ id: string }>(sql`insert into payroll_slips
          (institution_id, campus_id, run_id, user_id, profile_id, name, employee_id, designation, department, bank_name, iban,
           basic_minor, gross_minor, deductions_minor, net_minor, taxable_minor, tax_minor, warnings)
          values (${a.institutionId}, ${campusId}, ${runId}, ${slip.userId}, ${profile.profileId}, ${who?.name}, ${who?.employeeId ?? null},
            ${who?.designation ?? null}, ${who?.department ?? null}, ${profile.bankName}, ${profile.iban},
            ${slip.basicMinor}, ${slip.grossMinor}, ${slip.deductionsMinor}, ${slip.netMinor}, ${slip.taxableMinor}, ${slip.taxMinor},
            ${sql.raw('ARRAY[')}${sql.join(
              [...slip.warnings, ...extra].map((w) => sql`${w}`),
              sql`, `,
            )}${sql.raw(']::text[]')})
          returning id`)
      ).rows;
      for (const l of slip.lines)
        await tx.execute(sql`insert into payroll_lines
          (institution_id, campus_id, run_id, slip_id, component_id, loan_installment_id, kind, calc, label, amount_minor, units, rate_minor, taxable, explanation, position)
          values (${a.institutionId}, ${campusId}, ${runId}, ${row?.id}, ${l.componentId}, ${l.loanInstallmentId}, ${l.kind}, ${l.calc}, ${l.label},
            ${l.amountMinor}, ${l.units}, ${l.rateMinor}, ${l.taxable}, ${l.explanation}, ${l.position})`);
    }
    const t = totals(slips.map((s) => s.slip));
    await tx.execute(sql`update payroll_runs set staff_count = ${t.staff}, gross_minor = ${t.grossMinor},
      deductions_minor = ${t.deductionsMinor}, net_minor = ${t.netMinor}, tax_minor = ${t.taxMinor}, calculated_at = now(),
      basis = ${JSON.stringify({
        daysInMonth: days,
        dayDivisor: settings.dayDivisor,
        taxTable,
        excluded,
      })}::jsonb where id = ${runId}`);
  }

  // ── Adjustment runs ────────────────────────────────────────────────────
  addAdjustment(
    a: Actor,
    runId: string,
    input: {
      userId: string;
      kind: 'earning' | 'deduction';
      label: string;
      amountMinor: number;
      reason: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (run.kind !== 'adjustment') throw new AppError('PAYROLL_RUN_NOT_DRAFT');
      if (run.status !== 'draft')
        throw new AppError(run.locked_at ? 'PAYROLL_RUN_LOCKED' : 'PAYROLL_RUN_NOT_DRAFT');
      const campusId = run.campus_id;
      let slipId = (
        await tx.execute<{ id: string }>(
          sql`select id from payroll_slips where run_id = ${runId} and user_id = ${input.userId}`,
        )
      ).rows[0]?.id;
      if (!slipId) {
        const last = lastDay(run.period);
        const [p] = (await profilesInForce(tx, last, [input.userId])).filter(
          (x) => x.campusId === campusId,
        );
        const who = (await activeStaff(tx, [input.userId])).get(input.userId);
        if (!p || !who) throw new AppError('RESOURCE_NOT_FOUND');
        slipId = (
          await tx.execute<{ id: string }>(sql`insert into payroll_slips
            (institution_id, campus_id, run_id, user_id, profile_id, name, employee_id, designation, department, bank_name, iban,
             basic_minor, gross_minor, deductions_minor, net_minor)
            values (${a.institutionId}, ${campusId}, ${runId}, ${input.userId}, ${p.row.profileId}, ${who.name}, ${who.employeeId},
              ${who.designation}, ${who.department}, ${p.row.bankName}, ${p.row.iban}, 0, 0, 0, 0) returning id`)
        ).rows[0]?.id;
      }
      const [{ n } = { n: 0 }] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from payroll_lines where slip_id = ${slipId}`,
        )
      ).rows;
      const [line] = (
        await tx.execute<{ id: string }>(sql`insert into payroll_lines
          (institution_id, campus_id, run_id, slip_id, kind, calc, label, amount_minor, taxable, explanation, position)
          values (${a.institutionId}, ${campusId}, ${runId}, ${slipId}, ${input.kind}, 'adjustment', ${input.label},
            ${input.amountMinor}, false, ${input.reason}, ${n + 1}) returning id`)
      ).rows;
      await this.retotalAdjustment(tx, runId, slipId as string);
      await this.audit(tx, a, 'payroll.adjustment_added', 'payroll_run', runId, {
        kind: input.kind,
        label: input.label,
      });
      return { id: line?.id as string };
    });
  }

  removeAdjustment(a: Actor, runId: string, lineId: string) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (run.status !== 'draft')
        throw new AppError(run.locked_at ? 'PAYROLL_RUN_LOCKED' : 'PAYROLL_RUN_NOT_DRAFT');
      const [l] = (
        await tx.execute<{ slip_id: string }>(
          sql`delete from payroll_lines where id = ${lineId} and run_id = ${runId} and calc = 'adjustment' returning slip_id`,
        )
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      await this.retotalAdjustment(tx, runId, l.slip_id);
      await this.audit(tx, a, 'payroll.adjustment_removed', 'payroll_run', runId, {});
    });
  }

  private async retotalAdjustment(tx: Tx, runId: string, slipId: string) {
    const lines = (
      await tx.execute<{ kind: 'earning' | 'deduction'; amount_minor: number }>(
        sql`select kind, amount_minor from payroll_lines where slip_id = ${slipId}`,
      )
    ).rows;
    if (!lines.length) await tx.execute(sql`delete from payroll_slips where id = ${slipId}`);
    else {
      const earn = lines
        .filter((l) => l.kind === 'earning')
        .reduce((t, l) => t + l.amount_minor, 0);
      const ded = lines
        .filter((l) => l.kind === 'deduction')
        .reduce((t, l) => t + l.amount_minor, 0);
      const net = adjustmentNet(lines.map((l) => ({ kind: l.kind, amountMinor: l.amount_minor })));
      await tx.execute(sql`update payroll_slips set gross_minor = ${earn}, deductions_minor = ${ded}, net_minor = ${net},
        warnings = ${net < 0 ? sql`ARRAY['NEGATIVE_NET']::text[]` : sql`'{}'::text[]`} where id = ${slipId}`);
    }
    await tx.execute(sql`update payroll_runs r set staff_count = x.n, gross_minor = x.g, deductions_minor = x.d, net_minor = x.net,
      calculated_at = now() from (select count(*)::int n, coalesce(sum(gross_minor), 0) g, coalesce(sum(deductions_minor), 0) d,
        coalesce(sum(net_minor), 0) net from payroll_slips where run_id = ${runId}) x where r.id = ${runId}`);
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────
  discard(a: Actor, runId: string) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (run.status !== 'draft')
        throw new AppError(run.locked_at ? 'PAYROLL_RUN_LOCKED' : 'PAYROLL_RUN_NOT_DRAFT');
      await tx.execute(sql`update payroll_runs set status = 'discarded' where id = ${runId}`);
      await this.audit(tx, a, 'payroll.run_discarded', 'payroll_run', runId, {
        period: run.period,
      });
    });
  }

  submit(a: Actor, runId: string) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (run.status !== 'draft')
        throw new AppError(run.locked_at ? 'PAYROLL_RUN_LOCKED' : 'PAYROLL_RUN_NOT_DRAFT');
      if (!run.staff_count) throw new AppError('PAYROLL_RUN_EMPTY');
      const neg = (
        await tx.execute<{ name: string }>(
          sql`select name from payroll_slips where run_id = ${runId} and net_minor < 0 order by name`,
        )
      ).rows;
      if (neg.length)
        throw new AppError('PAYROLL_NEGATIVE_NET', { people: neg.map((n) => n.name) });
      if (run.kind === 'regular') {
        // Pay or loans changed after the figures were worked out: they must be worked out again first.
        const [stale] = (
          await tx.execute<{ stale: boolean }>(sql`select (
              exists (select 1 from staff_salary_profiles where campus_id = ${run.campus_id} and created_at > ${run.calculated_at}::timestamptz)
              or exists (select 1 from staff_loans where campus_id = ${run.campus_id} and created_at > ${run.calculated_at}::timestamptz)
              or exists (select 1 from staff_loan_events where campus_id = ${run.campus_id} and decided_at > ${run.calculated_at}::timestamptz)
            ) as stale`)
        ).rows;
        if (stale?.stale) throw new AppError('PAYROLL_STALE_RUN');
      }
      const [c] = (
        await tx.execute<{ name: string }>(
          sql`select name from campuses where id = ${run.campus_id}`,
        )
      ).rows;
      const net = Number(run.net_minor);
      const summary = `${run.kind === 'adjustment' ? 'Payroll correction' : 'Payroll'} ${periodLabel(run.period)} · ${c?.name ?? ''} · ${run.staff_count} staff · net ${pkr(net)}`;
      // The institute may have switched approval off for payroll runs (Approval Rules): then the
      // submitter's own submission is the decision.
      const request = (await isApprovalRequired(tx, 'payroll_run'))
        ? await requestApproval(tx, a, {
            kind: 'payroll_run',
            subjectId: runId,
            summary,
            amountMinor: net,
            campusId: run.campus_id,
          })
        : null;
      await tx.execute(sql`update payroll_runs set status = 'submitted', submitted_at = now(), submitted_by = ${a.userId},
        approval_request_id = ${request?.id ?? null}, rejected_reason = null where id = ${runId}`);
      if (!request) await runApproved(tx, a.institutionId, runId, a.userId);
      await this.audit(tx, a, 'payroll.run_submitted', 'payroll_run', runId, {
        period: run.period,
        netMinor: net,
        staff: run.staff_count,
      });
    });
  }

  // ── Paying ─────────────────────────────────────────────────────────────
  /**
   * Records payment of every unpaid payslip (or just the named ones). Safe to repeat with the same
   * key. When the last payslip is paid the run becomes `paid` and ONE expense is posted to the ledger
   * under "Salaries" for the net pay that went out.
   */
  pay(
    a: Actor,
    runId: string,
    input: {
      method: 'cash' | 'bank_transfer' | 'mobile_wallet' | 'cheque' | 'other';
      reference?: string;
      paidOn: string;
      idempotencyKey: string;
      slipIds?: string[];
    },
  ) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      const replay = await tx.execute<{
        n: number;
      }>(sql`select count(*)::int as n from payroll_payments
        where run_id = ${runId} and idempotency_key like ${`${input.idempotencyKey}:%`}`);
      if ((replay.rows[0]?.n ?? 0) > 0)
        return { paid: replay.rows[0]?.n ?? 0, replayed: true, runPaid: run.status === 'paid' };
      if (run.status === 'paid') throw new AppError('PAYROLL_ALREADY_PAID');
      if (run.status !== 'approved') throw new AppError('PAYROLL_NOT_APPROVED');
      const unpaid = (
        await tx.execute<{
          id: string;
          net_minor: number;
        }>(sql`select s.id, s.net_minor from payroll_slips s
          where s.run_id = ${runId} and s.net_minor > 0 and not exists (select 1 from payroll_payments p where p.slip_id = s.id)
          ${input.slipIds?.length ? sql`and s.id in (${ids(input.slipIds)})` : sql``} order by s.name`)
      ).rows;
      if (input.slipIds?.length && unpaid.length !== new Set(input.slipIds).size)
        throw new AppError('PAYROLL_ALREADY_PAID');
      for (const s of unpaid)
        await tx.execute(sql`insert into payroll_payments
          (institution_id, campus_id, run_id, slip_id, amount_minor, method, reference, paid_on, recorded_by, idempotency_key)
          values (${a.institutionId}, ${run.campus_id}, ${runId}, ${s.id}, ${s.net_minor}, ${input.method}, ${input.reference ?? null},
            ${input.paidOn}::date, ${a.userId}, ${`${input.idempotencyKey}:${s.id}`})`);
      const [left] = (
        await tx.execute<{
          n: number;
        }>(sql`select count(*)::int as n from payroll_slips s where s.run_id = ${runId} and s.net_minor > 0
          and not exists (select 1 from payroll_payments p where p.slip_id = s.id)`)
      ).rows;
      const runPaid = (left?.n ?? 0) === 0;
      if (runPaid) await this.markPaid(tx, a, runId, run);
      await this.audit(tx, a, 'payroll.slip_paid', 'payroll_run', runId, {
        count: unpaid.length,
        method: input.method,
        runPaid,
      });
      return { paid: unpaid.length, replayed: false, runPaid };
    });
  }

  private async markPaid(tx: Tx, a: Actor, runId: string, run: RunRow) {
    const [t] = (
      await tx.execute<{
        total: string;
        on_date: string | null;
      }>(sql`select coalesce(sum(amount_minor), 0)::text as total,
        max(paid_on)::text as on_date from payroll_payments where run_id = ${runId}`)
    ).rows;
    const total = Number(t?.total ?? 0);
    const entries: string[] = [];
    // One expense per run. The ledger's amount is an int4, so a run beyond PKR 21.47 million is posted in parts.
    for (let left = total; left > 0; left -= MAX_MINOR) {
      const part = Math.min(left, MAX_MINOR);
      const [e] = (
        await tx.execute<{ id: string }>(sql`insert into ledger_entries
          (institution_id, campus_id, kind, category, amount_minor, on_date, reference, note, recorded_by)
          values (${a.institutionId}, ${run.campus_id}, 'expense', 'Salaries', ${part}, ${t?.on_date}::date,
            ${`PAYROLL ${run.period}${run.kind === 'adjustment' ? ' adjustment' : ''} ${runId}`},
            ${`${run.kind === 'adjustment' ? 'Payroll correction' : 'Payroll'} ${periodLabel(run.period)}: net pay of ${run.staff_count} staff`},
            ${a.userId}) returning id`)
      ).rows;
      if (e) entries.push(e.id);
    }
    await tx.execute(sql`update payroll_runs set status = 'paid', paid_at = now(), paid_by = ${a.userId},
      ledger_entry_ids = ${sql.raw('ARRAY[')}${
        entries.length
          ? sql.join(
              entries.map((e) => sql`${e}::uuid`),
              sql`, `,
            )
          : sql.raw('')
      }${sql.raw(']::uuid[]')}
      where id = ${runId}`);
    await this.audit(tx, a, 'payroll.run_paid', 'payroll_run', runId, {
      period: run.period,
      amountMinor: total,
    });
  }

  // ── Files ──────────────────────────────────────────────────────────────
  /** Generic bank-transfer CSV: only locked runs, only people with a bank account on file. */
  bankFile(a: Actor, runId: string) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      if (!run.locked_at) throw new AppError('PAYROLL_NOT_APPROVED');
      const rows = (
        await tx.execute<{
          user_id: string;
          employee_id: string | null;
          name: string;
          bank_name: string | null;
          iban: string | null;
          net_minor: number;
        }>(sql`
          select user_id, employee_id, name, bank_name, iban, net_minor from payroll_slips where run_id = ${runId} and net_minor > 0 order by name`)
      ).rows;
      const withBank = rows
        .map((r) => ({ ...r, iban: this.box.openPii(r.iban, a.institutionId, r.user_id) }))
        .filter((r) => r.iban);
      await this.audit(tx, a, 'payroll.bank_file_exported', 'payroll_run', runId, {
        period: run.period,
        rows: withBank.length,
      });
      return {
        file: csvFile(
          ['Employee ID', 'Name', 'Bank', 'IBAN', 'Amount (PKR)', 'Reference'],
          withBank.map((r) => [
            r.employee_id,
            r.name,
            r.bank_name,
            r.iban,
            rupees(r.net_minor),
            `Salary ${run.period}`,
          ]),
        ),
        name: `bank-transfer-${run.period}.csv`,
        skipped: rows.length - withBank.length,
      };
    });
  }

  /** The payroll register: one row per person with every earning and deduction as its own column. */
  register(a: Actor, runId: string) {
    return this.tenant(a, async (tx) => {
      const run = await this.lockRun(tx, runId);
      const slips = (
        await tx.execute<{
          id: string;
          employee_id: string | null;
          name: string;
          designation: string | null;
          department: string | null;
          basic_minor: number;
          gross_minor: number;
          deductions_minor: number;
          net_minor: number;
        }>(sql`
          select id, employee_id, name, designation, department, basic_minor, gross_minor, deductions_minor, net_minor
          from payroll_slips where run_id = ${runId} order by name`)
      ).rows;
      const lines = (
        await tx.execute<{
          slip_id: string;
          kind: string;
          label: string;
          amount_minor: number;
          position: number;
        }>(
          sql`select slip_id, kind, label, amount_minor, position from payroll_lines where run_id = ${runId}`,
        )
      ).rows;
      const cols = (kind: string) => {
        const m = new Map<string, number>();
        for (const l of lines.filter((x) => x.kind === kind && x.label !== 'Basic salary'))
          m.set(l.label, Math.min(m.get(l.label) ?? 9999, l.position));
        return [...m.entries()]
          .sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]))
          .map(([k]) => k);
      };
      const earn = cols('earning');
      const ded = cols('deduction');
      const amt = (slip: string, kind: string, label: string) =>
        lines
          .filter((l) => l.slip_id === slip && l.kind === kind && l.label === label)
          .reduce((t, l) => t + l.amount_minor, 0) / 100;
      const head = [
        'Employee ID',
        'Name',
        'Designation',
        'Department',
        'Basic',
        ...earn,
        'Gross',
        ...ded,
        'Total deductions',
        'Net pay',
      ];
      const body = slips.map((s) => [
        s.employee_id,
        s.name,
        s.designation,
        s.department,
        s.basic_minor / 100,
        ...earn.map((e) => amt(s.id, 'earning', e)),
        s.gross_minor / 100,
        ...ded.map((d) => amt(s.id, 'deduction', d)),
        s.deductions_minor / 100,
        s.net_minor / 100,
      ]);
      const sumCol = (i: number) => body.reduce((t, r) => t + Number(r[i] ?? 0), 0);
      const foot = [
        '',
        'Total',
        '',
        '',
        ...head.slice(4).map((_, i) => Math.round(sumCol(i + 4) * 100) / 100),
      ];
      await this.audit(tx, a, 'payroll.register_exported', 'payroll_run', runId, {
        period: run.period,
        rows: slips.length,
      });
      return {
        file: buildXlsx(`Payroll ${run.period}`, [head, ...body, foot]),
        name: `payroll-register-${run.period}.xlsx`,
      };
    });
  }

  // ── Payslips (PDF) ─────────────────────────────────────────────────────
  /** A payslip for someone who manages payroll (any status) or for its owner (locked runs only). */
  async slipPdf(a: Actor, slipId: string, own: boolean, runId?: string) {
    const { slip, school, showPaisa, payDay } = await this.tenant(a, async (tx) => {
      const slip = await this.slipDetail(tx, a, {
        slipId,
        ...(runId ? { runId } : {}),
        ...(own ? { userId: a.userId } : {}),
      });
      const [set] = (
        await tx.execute<{
          name: string;
          address: string | null;
          phone: string | null;
          email: string | null;
          brand_color: string | null;
          logo: Buffer | null;
        }>(sql`
          select coalesce(st.display_name, i.legal_name) as name, st.address, st.phone, st.email, st.brand_color, st.logo
          from institutions i left join institution_settings st on st.institution_id = i.id where i.id = ${a.institutionId}`)
      ).rows;
      const cfg = await this.config.readSettings(tx);
      return { slip, school: set, showPaisa: cfg.showPaisa, payDay: cfg.payDay };
    });
    const doc: PayslipDoc = {
      title: slip.kind === 'adjustment' ? 'Payslip correction' : 'Payslip',
      period: slip.period as string,
      periodLabel: slip.periodLabel,
      campus: slip.campusName as string,
      adjusts: slip.adjustsPeriod ? periodLabel(slip.adjustsPeriod as string) : null,
      name: slip.name as string,
      employeeId: slip.employeeId as string | null,
      designation: slip.designation as string | null,
      department: slip.department as string | null,
      bankName: slip.bankName as string | null,
      ibanMasked: slip.ibanMasked,
      lines: slip.lines.map((l) => ({
        kind: l.kind as 'earning' | 'deduction',
        label: l.label as string,
        amountMinor: l.amountMinor as number,
        explanation: l.explanation as string,
      })),
      grossMinor: slip.grossMinor as number,
      deductionsMinor: slip.deductionsMinor as number,
      netMinor: slip.netMinor as number,
      paid: slip.paid ? { on: slip.paid.on as string, method: slip.paid.method as string } : null,
      draft: !['approved', 'paid'].includes(slip.runStatus as string),
      showPaisa,
      payDay,
    };
    const file = await renderPayslips(
      {
        name: school?.name ?? 'Organization',
        address: school?.address ?? null,
        phone: school?.phone ?? null,
        email: school?.email ?? null,
        brandColor: school?.brand_color ?? null,
        logo: usableLogo(school?.logo ?? null),
      },
      [doc],
    );
    const safe =
      (slip.name as string)
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'staff';
    return { file, name: `payslip-${slip.period}-${safe}.pdf` };
  }

  // ── A staff member's own payslips (self only) ──────────────────────────
  mine(a: Actor) {
    return this.tenant({ ...a, campus: ALL_CAMPUSES }, async (tx) =>
      (
        await tx.execute<Record<string, unknown>>(sql`
          select s.id, r.period, r.kind, r.status, s.gross_minor, s.deductions_minor, s.net_minor, p.paid_on::text as paid_on,
            c.name as campus_name
          from payroll_slips s join payroll_runs r on r.id = s.run_id
          join campuses c on c.id = r.campus_id and c.institution_id = r.institution_id
          left join payroll_payments p on p.slip_id = s.id
          where s.user_id = ${a.userId} and r.status in ('approved', 'paid')
          order by r.period desc, r.kind desc limit 120`)
      ).rows.map((r) => ({
        id: r.id,
        period: r.period,
        periodLabel: periodLabel(r.period as string),
        kind: r.kind,
        campusName: r.campus_name,
        grossMinor: r.gross_minor,
        deductionsMinor: r.deductions_minor,
        netMinor: r.net_minor,
        paidOn: r.paid_on,
      })),
    );
  }

  mineDetail(a: Actor, slipId: string) {
    return this.tenant({ ...a, campus: ALL_CAMPUSES }, (tx) =>
      this.slipDetail(tx, a, { slipId, userId: a.userId }),
    );
  }
}

export { tenantCtx };
