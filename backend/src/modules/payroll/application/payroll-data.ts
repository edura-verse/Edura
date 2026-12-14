import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import type { ComponentDef, LoanDue, StaffComponent, TaxTableDef } from '../domain/calc.js';

/** The readers behind a run: they only fetch inputs; every rule lives in domain/calc.ts. */

export interface ProfileRow {
  profileId: string;
  userId: string;
  structureId: string | null;
  basicMinor: number;
  overrides: Record<string, { amountMinor?: number | null; bps?: number | null }>;
  bankName: string | null;
  iban: string | null;
  effectiveFrom: string;
}
export interface StaffIdentity {
  name: string;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
}

/** The profile in force on `onDate` for each person (latest effective date; the newest row wins a tie). */
export async function profilesInForce(tx: Tx, onDate: string, userIds?: string[]) {
  const rows = (
    await tx.execute<{
      id: string;
      user_id: string;
      campus_id: string;
      structure_id: string | null;
      basic_minor: number;
      overrides: ProfileRow['overrides'];
      bank_name: string | null;
      iban: string | null;
      effective_from: string;
    }>(sql`
      select distinct on (user_id) id, user_id, campus_id, structure_id, basic_minor, overrides, bank_name, iban, effective_from::text
      from staff_salary_profiles
      where effective_from <= ${onDate}::date
        ${
          userIds
            ? sql`and user_id in (${sql.join(
                userIds.map((u) => sql`${u}::uuid`),
                sql`, `,
              )})`
            : sql``
        }
      order by user_id, effective_from desc, created_at desc`)
  ).rows;
  return rows.map((r) => ({
    campusId: r.campus_id,
    row: {
      profileId: r.id,
      userId: r.user_id,
      structureId: r.structure_id,
      basicMinor: r.basic_minor,
      overrides: r.overrides ?? {},
      bankName: r.bank_name,
      iban: r.iban,
      effectiveFrom: r.effective_from,
    } satisfies ProfileRow,
  }));
}

/** Name and job details of people who are active members and not archived. Others are not paid. */
export async function activeStaff(tx: Tx, userIds: string[]) {
  if (!userIds.length) return new Map<string, StaffIdentity>();
  const rows = (
    await tx.execute<{
      user_id: string;
      name: string;
      employee_id: string | null;
      designation: string | null;
      department: string | null;
    }>(sql`
      select m.user_id, u.display_name as name, sp.employee_id, sp.designation, sp.department
      from memberships m join users u on u.id = m.user_id
      left join staff_profiles sp on sp.institution_id = m.institution_id and sp.user_id = m.user_id
      where m.status = 'active' and sp.archived_at is null
        and m.user_id in (${sql.join(
          userIds.map((u) => sql`${u}::uuid`),
          sql`, `,
        )})`)
  ).rows;
  return new Map(
    rows.map((r) => [
      r.user_id,
      {
        name: r.name,
        employeeId: r.employee_id,
        designation: r.designation,
        department: r.department,
      } satisfies StaffIdentity,
    ]),
  );
}

/** Components of each structure (active ones), in pay-slip order. */
export async function structureComponents(tx: Tx, structureIds: string[]) {
  const out = new Map<string, ComponentDef[]>();
  if (!structureIds.length) return out;
  const rows = (
    await tx.execute<{
      structure_id: string;
      id: string;
      name: string;
      kind: 'earning' | 'deduction';
      calc: ComponentDef['calc'];
      amount_minor: number | null;
      bps: number | null;
      grace_units: number;
      taxable: boolean;
      position: number;
    }>(sql`
      select sc.structure_id, c.id, c.name, c.kind, c.calc, c.amount_minor, c.bps, c.grace_units, c.taxable, c.position
      from salary_structure_components sc join salary_components c on c.id = sc.component_id
      where c.active and sc.structure_id in (${sql.join(
        structureIds.map((s) => sql`${s}::uuid`),
        sql`, `,
      )})
      order by c.position, c.name`)
  ).rows;
  for (const r of rows) {
    const list = out.get(r.structure_id) ?? [];
    list.push({
      id: r.id,
      name: r.name,
      kind: r.kind,
      calc: r.calc,
      amountMinor: r.amount_minor,
      bps: r.bps,
      graceUnits: r.grace_units,
      taxable: r.taxable,
      position: r.position,
    });
    out.set(r.structure_id, list);
  }
  return out;
}

/** The profile's own amounts and rates laid over the structure's components. */
export function withOverrides(
  comps: ComponentDef[],
  overrides: ProfileRow['overrides'],
): StaffComponent[] {
  return comps.map((c) => ({
    ...c,
    overrideAmountMinor: overrides[c.id]?.amountMinor ?? null,
    overrideBps: overrides[c.id]?.bps ?? null,
  }));
}

/** Absent days and late marks of each person inside the month (as the campus recorded them). */
export async function attendanceCounts(tx: Tx, userIds: string[], from: string, to: string) {
  const out = new Map<string, { absent: number; late: number }>();
  if (!userIds.length) return out;
  const rows = (
    await tx.execute<{ user_id: string; absent: number; late: number }>(sql`
      select user_id, count(*) filter (where status = 'absent')::int as absent,
             count(*) filter (where status = 'late')::int as late
      from staff_attendance
      where on_date between ${from}::date and ${to}::date
        and user_id in (${sql.join(
          userIds.map((u) => sql`${u}::uuid`),
          sql`, `,
        )})
      group by user_id`)
  ).rows;
  for (const r of rows) out.set(r.user_id, { absent: r.absent, late: r.late });
  return out;
}

/** Loan installments due up to the run's month and not yet deducted, per person. */
export async function loansDue(tx: Tx, userIds: string[], period: string) {
  const out = new Map<string, LoanDue[]>();
  if (!userIds.length) return out;
  const rows = (
    await tx.execute<{
      user_id: string;
      id: string;
      loan_id: string;
      label: string;
      seq: number;
      total: number;
      amount_minor: number;
    }>(sql`
      select l.user_id, i.id, i.loan_id, l.label, i.seq, i.amount_minor,
        (select max(x.seq)::int from staff_loan_installments x where x.loan_id = i.loan_id) as total
      from staff_loan_installments i join staff_loans l on l.id = i.loan_id
      where i.status = 'scheduled' and l.status = 'active' and i.period <= ${period}
        and l.user_id in (${sql.join(
          userIds.map((u) => sql`${u}::uuid`),
          sql`, `,
        )})
      order by l.user_id, i.period, i.seq`)
  ).rows;
  for (const r of rows) {
    const list = out.get(r.user_id) ?? [];
    list.push({
      installmentId: r.id,
      loanId: r.loan_id,
      label: r.label,
      seq: r.seq,
      of: r.total,
      amountMinor: r.amount_minor,
    });
    out.set(r.user_id, list);
  }
  return out;
}

/** The tax table in force for the month (the newest one that has started and not ended), with its slabs. */
export async function taxTableFor(tx: Tx, from: string, to: string): Promise<TaxTableDef | null> {
  const [t] = (
    await tx.execute<{ id: string; name: string; basis: 'annual' | 'monthly' }>(sql`
      select id, name, basis from tax_tables
      where active and effective_from <= ${to}::date and (effective_to is null or effective_to >= ${from}::date)
      order by effective_from desc, created_at desc limit 1`)
  ).rows;
  if (!t) return null;
  const slabs = (
    await tx.execute<{ from_minor: string; fixed_minor: string; bps: number }>(
      sql`select from_minor, fixed_minor, bps from tax_slabs where tax_table_id = ${t.id} order by from_minor`,
    )
  ).rows;
  return {
    id: t.id,
    name: t.name,
    basis: t.basis,
    slabs: slabs.map((s) => ({
      fromMinor: Number(s.from_minor),
      fixedMinor: Number(s.fixed_minor),
      bps: s.bps,
    })),
  };
}
