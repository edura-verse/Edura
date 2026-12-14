import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';

export type EmploymentStatus = 'active' | 'probation' | 'notice' | 'exited';

export interface EmploymentSnapshot {
  /** false = HR has not recorded anything for this person yet; status is then 'active'. */
  recorded: boolean;
  status: EmploymentStatus;
  contractType: string | null;
  contractStart: string | null;
  contractEnd: string | null;
  probationEnd: string | null;
  /** In notice or exited: the last day they work (payroll pays up to it). */
  lastWorkingDay: string | null;
  exitedOn: string | null;
  /** Set when the exit is completed: payroll should include the final settlement. */
  finalSettlement: boolean;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const iso = (d: string, what: string) => {
  if (!ISO.test(d)) throw new Error(`${what} must be YYYY-MM-DD`);
  return d;
};

/** Employment state of one staff member. Needs a tenant transaction (RLS). Read-only. */
export async function employmentStatus(tx: Tx, staffUserId: string): Promise<EmploymentSnapshot> {
  const [r] = (
    await tx.execute<{
      status: EmploymentStatus;
      contract_type: string | null;
      contract_start: string | null;
      contract_end: string | null;
      probation_end: string | null;
      last_working_day: string | null;
      exited_on: string | null;
      final_settlement: boolean;
    }>(sql`
      select status, contract_type, contract_start::text, contract_end::text, probation_end::text,
        last_working_day::text, exited_on::text, final_settlement
      from hr_employment where user_id = ${staffUserId}`)
  ).rows;
  if (!r)
    return {
      recorded: false,
      status: 'active',
      contractType: null,
      contractStart: null,
      contractEnd: null,
      probationEnd: null,
      lastWorkingDay: null,
      exitedOn: null,
      finalSettlement: false,
    };
  return {
    recorded: true,
    status: r.status,
    contractType: r.contract_type,
    contractStart: r.contract_start,
    contractEnd: r.contract_end,
    probationEnd: r.probation_end,
    lastWorkingDay: r.last_working_day,
    exitedOn: r.exited_on,
    finalSettlement: r.final_settlement,
  };
}

/**
 * Days of APPROVED leave inside [from, to] (ISO dates, both inclusive), split into paid and unpaid
 * leave types. Counts working days only (days off and published holidays are never leave days);
 * a half day counts 0.5. Leave still waiting for approval, rejected or cancelled counts for nothing.
 * Needs a tenant transaction; in a campus it sees that campus's leave (campus RLS).
 */
export async function leaveDaysInPeriod(
  tx: Tx,
  staffUserId: string,
  from: string,
  to: string,
): Promise<{ paid: number; unpaid: number; total: number }> {
  const [r] = (
    await tx.execute<{ paid: number; unpaid: number }>(sql`
      select coalesce(sum(d.fraction) filter (where t.paid), 0)::float8 as paid,
             coalesce(sum(d.fraction) filter (where not t.paid), 0)::float8 as unpaid
      from leave_days d
      join leave_applications a on a.id = d.application_id and a.status = 'approved'
      join leave_types t on t.id = a.leave_type_id
      where d.user_id = ${staffUserId}
        and d.on_date between ${iso(from, 'from')}::date and ${iso(to, 'to')}::date`)
  ).rows;
  const paid = r?.paid ?? 0;
  const unpaid = r?.unpaid ?? 0;
  return { paid, unpaid, total: paid + unpaid };
}

/** Days of approved UNPAID leave inside [from, to]: what payroll deducts for. */
export async function unpaidLeaveDays(
  tx: Tx,
  staffUserId: string,
  from: string,
  to: string,
): Promise<number> {
  return (await leaveDaysInPeriod(tx, staffUserId, from, to)).unpaid;
}
