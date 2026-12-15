import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { HIDDEN } from '../../../platform/audit/describe.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { CALCS, type Calc, EARNING_CALCS } from '../domain/calc.js';
import { maskIban, normalizeIban, validIban } from './iban.js';

export interface ComponentInput {
  name: string;
  kind: 'earning' | 'deduction';
  calc: Calc;
  amountMinor?: number | null;
  bps?: number | null;
  graceUnits?: number;
  taxable?: boolean;
  position?: number;
  active?: boolean;
}
export interface SlabInput {
  fromMinor: number;
  fixedMinor: number;
  bps: number;
}
export interface ProfileInput {
  userId: string;
  campusId: string;
  structureId?: string | null;
  basicMinor: number;
  overrides?: Record<string, { amountMinor?: number | null; bps?: number | null }>;
  bankName?: string | null;
  iban?: string | null;
  effectiveFrom: string;
  note?: string | null;
}

const bad = (message: string) => invalid('body', message);
const nonEmpty = <T>(a: T[]) => a.length > 0;

/** Salary components, structures, salary profiles, tax tables and settings: payroll's configuration. */
@Injectable()
export class PayrollConfigService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
  ) {
    super(db);
  }

  // ── Components ─────────────────────────────────────────────────────────
  listComponents(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          kind: string;
          calc: string;
          amount_minor: number | null;
          bps: number | null;
          grace_units: number;
          taxable: boolean;
          position: number;
          active: boolean;
        }>(sql`select id, name, kind, calc, amount_minor, bps, grace_units, taxable, position, active
               from salary_components order by active desc, position, name`)
      ).rows.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        calc: c.calc,
        amountMinor: c.amount_minor,
        bps: c.bps,
        graceUnits: c.grace_units,
        taxable: c.taxable,
        position: c.position,
        active: c.active,
      })),
    );
  }

  private checkComponent(i: ComponentInput) {
    if (!(CALCS as readonly string[]).includes(i.calc)) throw bad('Unknown calculation');
    if (i.kind === 'earning' && !EARNING_CALCS.includes(i.calc))
      throw bad('An earning is a fixed amount or a percentage of basic pay');
    const needsAmount = i.calc === 'fixed';
    const needsBps = i.calc === 'bps_basic' || i.calc === 'bps_gross';
    if (needsAmount && i.amountMinor == null) throw bad('Enter the fixed amount');
    if (needsBps && i.bps == null) throw bad('Enter the percentage');
    if (i.calc === 'per_late_mark' && i.amountMinor == null && i.bps == null)
      throw bad('Enter an amount per late mark, or the share of a day it costs');
  }

  saveComponent(a: Actor, input: ComponentInput, id?: string) {
    this.checkComponent(input);
    return this.tenant(a, async (tx) => {
      const v = {
        name: input.name,
        kind: input.kind,
        calc: input.calc,
        amountMinor: input.amountMinor ?? null,
        bps: input.bps ?? null,
        graceUnits: input.calc === 'per_late_mark' ? (input.graceUnits ?? 0) : 0,
        taxable: input.kind === 'earning' ? (input.taxable ?? false) : false,
        position: input.position ?? 100,
        active: input.active ?? true,
      };
      let rowId = id;
      try {
        if (id) {
          const r =
            await tx.execute(sql`update salary_components set name = ${v.name}, kind = ${v.kind}, calc = ${v.calc},
            amount_minor = ${v.amountMinor}, bps = ${v.bps}, grace_units = ${v.graceUnits}, taxable = ${v.taxable},
            position = ${v.position}, active = ${v.active} where id = ${id}`);
          if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
        } else {
          const r = await tx.execute<{ id: string }>(sql`insert into salary_components
            (institution_id, name, kind, calc, amount_minor, bps, grace_units, taxable, position, active)
            values (${a.institutionId}, ${v.name}, ${v.kind}, ${v.calc}, ${v.amountMinor}, ${v.bps}, ${v.graceUnits},
              ${v.taxable}, ${v.position}, ${v.active}) returning id`);
          rowId = r.rows[0]?.id;
        }
      } catch (e) {
        if (
          (e as { cause?: { constraint?: string } }).cause?.constraint ===
          'salary_components_name_key'
        )
          throw new AppError('RESOURCE_CONFLICT', { message: 'A component with that name exists' });
        throw e;
      }
      await this.audit(tx, a, 'payroll.component_saved', 'salary_component', rowId, {
        name: v.name,
        kind: v.kind,
        calc: v.calc,
      });
      return { id: rowId as string };
    });
  }

  // ── Structures ─────────────────────────────────────────────────────────
  listStructures(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          active: boolean;
          component_ids: string[];
          staff: number;
        }>(sql`select s.id, s.name, s.active,
                 coalesce((select array_agg(sc.component_id order by c.position, c.name)
                    from salary_structure_components sc join salary_components c on c.id = sc.component_id
                    where sc.structure_id = s.id), '{}') as component_ids,
                 (select count(distinct p.user_id)::int from staff_salary_profiles p where p.structure_id = s.id) as staff
               from salary_structures s order by s.active desc, s.name`)
      ).rows.map((s) => ({
        id: s.id,
        name: s.name,
        active: s.active,
        componentIds: s.component_ids,
        staffCount: s.staff,
      })),
    );
  }

  saveStructure(
    a: Actor,
    input: { name: string; componentIds: string[]; active?: boolean },
    id?: string,
  ) {
    return this.tenant(a, async (tx) => {
      const ids = [...new Set(input.componentIds)];
      if (ids.length) {
        const found = await tx.execute<{ id: string }>(
          sql`select id from salary_components where id in (${sql.join(
            ids.map((x) => sql`${x}::uuid`),
            sql`, `,
          )}) and active`,
        );
        if (found.rows.length !== ids.length)
          throw bad('Choose components that exist and are active');
        const loans = await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from salary_components where calc = 'loan_installment' and id in (${sql.join(
            ids.map((x) => sql`${x}::uuid`),
            sql`, `,
          )})`,
        );
        if ((loans.rows[0]?.n ?? 0) > 1) throw bad('Add the loan installment component only once');
      }
      let rowId = id;
      try {
        if (id) {
          const r = await tx.execute(
            sql`update salary_structures set name = ${input.name}, active = ${input.active ?? true} where id = ${id}`,
          );
          if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
          await tx.execute(sql`delete from salary_structure_components where structure_id = ${id}`);
        } else {
          const r = await tx.execute<{
            id: string;
          }>(sql`insert into salary_structures (institution_id, name, active)
            values (${a.institutionId}, ${input.name}, ${input.active ?? true}) returning id`);
          rowId = r.rows[0]?.id;
        }
      } catch (e) {
        if (
          (e as { cause?: { constraint?: string } }).cause?.constraint ===
          'salary_structures_name_key'
        )
          throw new AppError('RESOURCE_CONFLICT', { message: 'A structure with that name exists' });
        throw e;
      }
      for (const c of ids)
        await tx.execute(sql`insert into salary_structure_components (institution_id, structure_id, component_id)
          values (${a.institutionId}, ${rowId}, ${c})`);
      await this.audit(tx, a, 'payroll.structure_saved', 'salary_structure', rowId, {
        name: input.name,
        components: ids.length,
      });
      return { id: rowId as string };
    });
  }

  // ── Salary profiles ────────────────────────────────────────────────────
  /** The profile in force today for each person, plus staff who have none (with the salary typed on their staff profile). */
  profiles(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const rows = (
        await tx.execute<{
          id: string;
          user_id: string;
          name: string;
          employee_id: string | null;
          designation: string | null;
          department: string | null;
          campus_id: string;
          campus_name: string;
          structure_id: string | null;
          structure_name: string | null;
          basic_minor: number;
          overrides: unknown;
          bank_name: string | null;
          iban: string | null;
          effective_from: string;
          upcoming: string | null;
        }>(sql`
          select distinct on (p.user_id) p.id, p.user_id, u.display_name as name, sp.employee_id, sp.designation, sp.department,
            p.campus_id, c.name as campus_name, p.structure_id, st.name as structure_name, p.basic_minor, p.overrides,
            p.bank_name, p.iban, p.effective_from::text,
            (select min(n.effective_from)::text from staff_salary_profiles n where n.user_id = p.user_id and n.effective_from > ${today}::date) as upcoming
          from staff_salary_profiles p
          join users u on u.id = p.user_id
          join campuses c on c.id = p.campus_id and c.institution_id = p.institution_id
          left join salary_structures st on st.id = p.structure_id
          left join staff_profiles sp on sp.institution_id = p.institution_id and sp.user_id = p.user_id
          where p.effective_from <= ${today}::date
          order by p.user_id, p.effective_from desc, p.created_at desc`)
      ).rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        name: r.name,
        employeeId: r.employee_id,
        designation: r.designation,
        department: r.department,
        campusId: r.campus_id,
        campusName: r.campus_name,
        structureId: r.structure_id,
        structureName: r.structure_name,
        basicMinor: r.basic_minor,
        overrides: r.overrides,
        bankName: r.bank_name,
        ibanMasked: maskIban(this.box.openPii(r.iban, a.institutionId, r.user_id)),
        effectiveFrom: r.effective_from,
        upcomingChangeOn: r.upcoming,
      }));
      const missing = (
        await tx.execute<{
          user_id: string;
          name: string;
          employee_id: string | null;
          designation: string | null;
          salary_minor: number | null;
        }>(sql`
          select m.user_id, u.display_name as name, sp.employee_id, sp.designation, sp.salary_minor
          from memberships m join users u on u.id = m.user_id
          left join staff_profiles sp on sp.institution_id = m.institution_id and sp.user_id = m.user_id
          where m.status = 'active' and sp.archived_at is null and ${memberInScope('m')}
            and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                        where mr.membership_id = m.id and r.key not in ('student', 'guardian'))
            and not exists (select 1 from staff_salary_profiles p where p.institution_id = m.institution_id and p.user_id = m.user_id)
          order by u.display_name`)
      ).rows.map((r) => ({
        userId: r.user_id,
        name: r.name,
        employeeId: r.employee_id,
        designation: r.designation,
        suggestedBasicMinor: r.salary_minor,
      }));
      return { profiles: rows, withoutProfile: missing };
    });
  }

  profileHistory(a: Actor, userId: string) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{
          id: string;
          campus_id: string;
          structure_id: string | null;
          basic_minor: number;
          overrides: unknown;
          bank_name: string | null;
          iban: string | null;
          effective_from: string;
          note: string | null;
          created_by: string | null;
          created_at: string;
        }>(sql`select id, campus_id, structure_id, basic_minor, overrides, bank_name, iban, effective_from::text, note, created_by, created_at::text
               from staff_salary_profiles where user_id = ${userId} order by effective_from desc, created_at desc`)
      ).rows;
      if (!rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      return rows.map((r) => ({
        id: r.id,
        campusId: r.campus_id,
        structureId: r.structure_id,
        basicMinor: r.basic_minor,
        overrides: r.overrides,
        bankName: r.bank_name,
        ibanMasked: maskIban(this.box.openPii(r.iban, a.institutionId, userId)),
        effectiveFrom: r.effective_from,
        note: r.note,
        createdBy: r.created_by,
        createdAt: r.created_at,
      }));
    });
  }

  /** A change of pay is a new row from its effective date; the old one stays as history. */
  addProfile(a: Actor, input: ProfileInput) {
    return this.tenant(a, async (tx) => {
      const [m] = (
        await tx.execute<{ id: string }>(sql`select m.id from memberships m
          where m.user_id = ${input.userId} and ${memberInScope('m')}
            and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                        where mr.membership_id = m.id and r.key not in ('student', 'guardian'))`)
      ).rows;
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      if (input.structureId) {
        const [s] = (
          await tx.execute<{ id: string }>(
            sql`select id from salary_structures where id = ${input.structureId} and active`,
          )
        ).rows;
        if (!s) throw bad('Choose an active salary structure');
      }
      const overrides = input.overrides ?? {};
      if (Object.keys(overrides).length) {
        const inStructure = input.structureId
          ? (
              await tx.execute<{ component_id: string }>(
                sql`select component_id from salary_structure_components where structure_id = ${input.structureId}`,
              )
            ).rows.map((r) => r.component_id)
          : [];
        for (const k of Object.keys(overrides))
          if (!inStructure.includes(k))
            throw bad('An override must be for a component of the structure');
      }
      const [prev] = (
        await tx.execute<{
          basic_minor: number;
          iban: string | null;
        }>(sql`select basic_minor, iban from staff_salary_profiles
          where user_id = ${input.userId} order by effective_from desc, created_at desc limit 1`)
      ).rows;
      // Left out: the account carries over from the last profile (a pay change should not lose it).
      // `null` removes it.
      let iban: string | null = input.iban === undefined ? (prev?.iban ?? null) : null;
      if (input.iban) {
        const n = normalizeIban(input.iban);
        if (!validIban(n))
          throw bad('That is not a valid Pakistani IBAN (24 characters, starting PK)');
        iban = this.box.sealPii(n, a.institutionId, input.userId);
      }
      const [row] = (
        await tx.execute<{ id: string }>(sql`insert into staff_salary_profiles
          (institution_id, campus_id, user_id, structure_id, basic_minor, overrides, bank_name, iban, effective_from, note, created_by)
          values (${a.institutionId}, ${input.campusId}, ${input.userId}, ${input.structureId ?? null}, ${input.basicMinor},
            ${JSON.stringify(overrides)}::jsonb, ${input.bankName ?? null}, ${iban}, ${input.effectiveFrom}::date, ${input.note ?? null}, ${a.userId})
          returning id`)
      ).rows;
      await this.audit(tx, a, 'payroll.profile_saved', 'user', input.userId, {
        // What a person is paid is not for everyone who can read the audit log: only THAT it changed is kept.
        changes:
          prev && prev.basic_minor !== input.basicMinor ? { basicMinor: [HIDDEN, HIDDEN] } : {},
        effectiveFrom: input.effectiveFrom,
      });
      return { id: row?.id as string };
    });
  }

  // ── Tax tables ─────────────────────────────────────────────────────────
  listTaxTables(a: Actor) {
    return this.tenant(a, async (tx) => {
      const tables = (
        await tx.execute<{
          id: string;
          name: string;
          basis: string;
          effective_from: string;
          effective_to: string | null;
          active: boolean;
        }>(
          sql`select id, name, basis, effective_from::text, effective_to::text, active from tax_tables order by effective_from desc, name`,
        )
      ).rows;
      const slabs = (
        await tx.execute<{
          tax_table_id: string;
          from_minor: string;
          fixed_minor: string;
          bps: number;
        }>(
          sql`select tax_table_id, from_minor, fixed_minor, bps from tax_slabs order by tax_table_id, from_minor`,
        )
      ).rows;
      return tables.map((t) => ({
        id: t.id,
        name: t.name,
        basis: t.basis,
        effectiveFrom: t.effective_from,
        effectiveTo: t.effective_to,
        active: t.active,
        slabs: slabs
          .filter((s) => s.tax_table_id === t.id)
          .map((s) => ({
            fromMinor: Number(s.from_minor),
            fixedMinor: Number(s.fixed_minor),
            bps: s.bps,
          })),
      }));
    });
  }

  saveTaxTable(
    a: Actor,
    input: {
      name: string;
      basis: 'annual' | 'monthly';
      effectiveFrom: string;
      effectiveTo?: string | null;
      active?: boolean;
      slabs: SlabInput[];
    },
    id?: string,
  ) {
    const slabs = [...input.slabs].sort((x, y) => x.fromMinor - y.fromMinor);
    if (!nonEmpty(slabs) || slabs[0]?.fromMinor !== 0) throw bad('The first slab must start at 0');
    for (let i = 1; i < slabs.length; i++)
      if (slabs[i]?.fromMinor === slabs[i - 1]?.fromMinor)
        throw bad('Two slabs start at the same amount');
    return this.tenant(a, async (tx) => {
      let rowId = id;
      if (id) {
        const r =
          await tx.execute(sql`update tax_tables set name = ${input.name}, basis = ${input.basis},
          effective_from = ${input.effectiveFrom}::date, effective_to = ${input.effectiveTo ?? null}::date, active = ${input.active ?? true}
          where id = ${id}`);
        if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
        await tx.execute(sql`delete from tax_slabs where tax_table_id = ${id}`);
      } else {
        rowId = (
          await tx.execute<{
            id: string;
          }>(sql`insert into tax_tables (institution_id, name, basis, effective_from, effective_to, active)
            values (${a.institutionId}, ${input.name}, ${input.basis}, ${input.effectiveFrom}::date, ${input.effectiveTo ?? null}::date, ${input.active ?? true})
            returning id`)
        ).rows[0]?.id;
      }
      for (const s of slabs)
        await tx.execute(sql`insert into tax_slabs (institution_id, tax_table_id, from_minor, fixed_minor, bps)
          values (${a.institutionId}, ${rowId}, ${s.fromMinor}, ${s.fixedMinor}, ${s.bps})`);
      await this.audit(tx, a, 'payroll.tax_table_saved', 'tax_table', rowId, {
        name: input.name,
        slabs: slabs.length,
        effectiveFrom: input.effectiveFrom,
      });
      return { id: rowId as string };
    });
  }

  // ── Settings ───────────────────────────────────────────────────────────
  settings(a: Actor) {
    return this.tenant(a, (tx) => this.readSettings(tx));
  }

  async readSettings(tx: Tx) {
    const [r] = (
      await tx.execute<{ day_divisor: number | null; pay_day: number; show_paisa: boolean }>(
        sql`select day_divisor, pay_day, show_paisa from payroll_settings`,
      )
    ).rows;
    return {
      dayDivisor: r?.day_divisor ?? null,
      payDay: r?.pay_day ?? 1,
      showPaisa: r?.show_paisa ?? true,
    };
  }

  saveSettings(a: Actor, s: { dayDivisor: number | null; payDay: number; showPaisa: boolean }) {
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`insert into payroll_settings (institution_id, day_divisor, pay_day, show_paisa)
        values (${a.institutionId}, ${s.dayDivisor}, ${s.payDay}, ${s.showPaisa})
        on conflict (institution_id) do update set day_divisor = excluded.day_divisor, pay_day = excluded.pay_day,
          show_paisa = excluded.show_paisa, updated_at = now()`);
      await this.audit(tx, a, 'payroll.settings_saved', 'payroll_settings', undefined, {
        dayDivisor: s.dayDivisor,
        payDay: s.payDay,
      });
    });
  }
}
