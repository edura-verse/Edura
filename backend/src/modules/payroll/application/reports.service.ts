import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { firstDay, lastDay } from '../domain/period.js';
import { PayrollConfigService } from './config.service.js';
import { csvFile, rupees } from './exports.js';
import { taxTableFor } from './payroll-data.js';

/** Dashboard and the three reports. Figures come from locked runs only (approved or paid). */
@Injectable()
export class PayrollReportsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(PayrollConfigService) private readonly config: PayrollConfigService,
  ) {
    super(db);
  }

  dashboard(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const period = today.slice(0, 7);
      const runs = (
        await tx.execute<
          Record<string, unknown>
        >(sql`select r.id, r.campus_id, c.name as campus_name, r.kind, r.status, r.staff_count, r.net_minor::text
          from payroll_runs r join campuses c on c.id = r.campus_id and c.institution_id = r.institution_id
          where r.period = ${period} and r.status <> 'discarded' order by c.name, r.created_at`)
      ).rows;
      const trend = (
        await tx.execute<{
          period: string;
          net: string;
          gross: string;
        }>(sql`select period, sum(net_minor)::text as net, sum(gross_minor)::text as gross
          from payroll_runs where status in ('approved', 'paid') group by period order by period desc limit 6`)
      ).rows;
      const [loans] = (
        await tx.execute<{
          active: number;
          outstanding: string;
        }>(sql`select count(*) filter (where l.status = 'active')::int as active,
          coalesce((select sum(i.amount_minor) from staff_loan_installments i join staff_loans l2 on l2.id = i.loan_id
            where l2.status = 'active' and i.status = 'scheduled'), 0)::text as outstanding from staff_loans l`)
      ).rows;
      const [pending] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from payroll_runs where status = 'submitted'`,
        )
      ).rows;
      const p = await this.config.profiles(a);
      const tax = await taxTableFor(tx, firstDay(period), lastDay(period));
      return {
        period,
        runsThisMonth: runs.map((r) => ({
          id: r.id,
          campusId: r.campus_id,
          campusName: r.campus_name,
          kind: r.kind,
          status: r.status,
          staffCount: r.staff_count,
          netMinor: Number(r.net_minor),
        })),
        awaitingApproval: pending?.n ?? 0,
        staffWithProfile: p.profiles.length,
        staffWithoutProfile: p.withoutProfile.length,
        monthlyBasicMinor: p.profiles.reduce((t, x) => t + x.basicMinor, 0),
        activeLoans: loans?.active ?? 0,
        loansOutstandingMinor: Number(loans?.outstanding ?? 0),
        taxTableInForce: tax ? tax.name : null,
        trend: trend
          .reverse()
          .map((t) => ({ period: t.period, netMinor: Number(t.net), grossMinor: Number(t.gross) })),
      };
    });
  }

  /** Cost of locked runs by month, campus and department. */
  cost(a: Actor, f: { from: string; to: string }) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<
          Record<string, unknown>
        >(sql`select r.period, c.name as campus, coalesce(s.department, 'No department') as department,
            count(distinct s.user_id)::int as staff, sum(s.gross_minor)::bigint::text as gross, sum(s.deductions_minor)::bigint::text as deductions,
            sum(s.net_minor)::bigint::text as net, sum(s.tax_minor)::bigint::text as tax
          from payroll_slips s join payroll_runs r on r.id = s.run_id
          join campuses c on c.id = r.campus_id and c.institution_id = r.institution_id
          where r.status in ('approved', 'paid') and r.period between ${f.from} and ${f.to}
          group by r.period, c.name, coalesce(s.department, 'No department') order by r.period, c.name, department`)
      ).rows.map((r) => ({
        period: r.period,
        campus: r.campus,
        department: r.department,
        staff: r.staff,
        grossMinor: Number(r.gross),
        deductionsMinor: Number(r.deductions),
        netMinor: Number(r.net),
        taxMinor: Number(r.tax),
      })),
    );
  }

  components(a: Actor, f: { from: string; to: string }) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<
          Record<string, unknown>
        >(sql`select l.kind, l.label, count(*)::int as lines, sum(l.amount_minor)::bigint::text as total
          from payroll_lines l join payroll_runs r on r.id = l.run_id
          where r.status in ('approved', 'paid') and r.period between ${f.from} and ${f.to}
          group by l.kind, l.label order by l.kind, sum(l.amount_minor) desc`)
      ).rows.map((r) => ({
        kind: r.kind,
        label: r.label,
        lines: r.lines,
        totalMinor: Number(r.total),
      })),
    );
  }

  loansOutstanding(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<
          Record<string, unknown>
        >(sql`select l.id, u.display_name as name, l.kind, l.label, l.principal_minor, l.start_period,
            coalesce(sum(i.amount_minor) filter (where i.status = 'scheduled'), 0)::bigint::text as outstanding,
            count(i.id) filter (where i.status = 'scheduled')::int as remaining, min(i.period) filter (where i.status = 'scheduled') as next_due
          from staff_loans l join users u on u.id = l.user_id join staff_loan_installments i on i.loan_id = l.id
          where l.status = 'active' group by l.id, u.display_name order by u.display_name, l.created_at`)
      ).rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        label: r.label,
        principalMinor: Number(r.principal_minor),
        startPeriod: r.start_period,
        outstandingMinor: Number(r.outstanding),
        remaining: r.remaining,
        nextDue: r.next_due,
      })),
    );
  }

  // CSV forms of the reports (every cell formula-escaped).
  costCsv = async (a: Actor, f: { from: string; to: string }) =>
    csvFile(
      [
        'Month',
        'Campus',
        'Department',
        'Staff',
        'Gross (PKR)',
        'Deductions (PKR)',
        'Net (PKR)',
        'Tax withheld (PKR)',
      ],
      (await this.cost(a, f)).map((r) => [
        r.period,
        r.campus,
        r.department,
        r.staff,
        rupees(r.grossMinor),
        rupees(r.deductionsMinor),
        rupees(r.netMinor),
        rupees(r.taxMinor),
      ]),
    );
  componentsCsv = async (a: Actor, f: { from: string; to: string }) =>
    csvFile(
      ['Type', 'Component', 'Lines', 'Total (PKR)'],
      (await this.components(a, f)).map((r) => [r.kind, r.label, r.lines, rupees(r.totalMinor)]),
    );
  loansCsv = async (a: Actor) =>
    csvFile(
      [
        'Name',
        'Type',
        'Description',
        'Principal (PKR)',
        'Starts',
        'Outstanding (PKR)',
        'Installments left',
        'Next due',
      ],
      (await this.loansOutstanding(a)).map((r) => [
        r.name,
        r.kind,
        r.label,
        rupees(r.principalMinor),
        r.startPeriod,
        rupees(r.outstandingMinor),
        r.remaining,
        r.nextDue,
      ]),
    );
}
