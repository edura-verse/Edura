import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  memberFk,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';

// os-s4: Payroll (spec Stage 4). Money is integer paisa (int4 per person, bigint for totals and tax
// slabs), rates are basis points. Configuration (components, structures, tax tables, settings) is
// organization-level; everything that belongs to a campus's payroll carries campus_id + campus RLS.

const CALCS = `'fixed', 'bps_basic', 'bps_gross', 'per_absent_day', 'per_late_mark', 'per_unpaid_leave_day', 'tax_table', 'loan_installment'`;

/** One line type on a payslip: an earning or a deduction, and how its amount is worked out. */
export const salaryComponents = pgTable(
  'salary_components',
  {
    institutionId: tenantCol(),
    id: idCol(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    calc: text('calc').notNull(),
    amountMinor: integer('amount_minor'),
    bps: integer('bps'),
    graceUnits: smallint('grace_units').notNull().default(0),
    taxable: boolean('taxable').notNull().default(false),
    position: smallint('position').notNull().default(100),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('salary_components_tenant_id_key').on(t.institutionId, t.id),
    unique('salary_components_name_key').on(t.institutionId, t.name),
    check('salary_components_kind', sql`${t.kind} in ('earning', 'deduction')`),
    check('salary_components_calc', sql.raw(`"calc" in (${CALCS})`)),
    // Earnings are a fixed amount or a share of basic; the rest depend on gross or on attendance.
    check(
      'salary_components_earning_calc',
      sql`${t.kind} = 'deduction' or ${t.calc} in ('fixed', 'bps_basic')`,
    ),
    check('salary_components_amount', sql`${t.amountMinor} is null or ${t.amountMinor} >= 0`),
    check('salary_components_bps', sql`${t.bps} is null or ${t.bps} between 0 and 100000`),
    check('salary_components_grace', sql`${t.graceUnits} between 0 and 31`),
  ],
);

/** A named set of components (e.g. "Teaching staff"). */
export const salaryStructures = pgTable(
  'salary_structures',
  {
    institutionId: tenantCol(),
    id: idCol(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('salary_structures_tenant_id_key').on(t.institutionId, t.id),
    unique('salary_structures_name_key').on(t.institutionId, t.name),
  ],
);

export const salaryStructureComponents = pgTable(
  'salary_structure_components',
  {
    institutionId: tenantCol(),
    structureId: uuid('structure_id').notNull(),
    componentId: uuid('component_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.structureId, t.componentId] }),
    tenantFk(t, t.structureId, salaryStructures),
    tenantFk(t, t.componentId, salaryComponents),
  ],
);

/**
 * What one person is paid, as a history: a change is a NEW row with its own effective date, never an
 * edit (REVOKE UPDATE, DELETE). The profile in force for a month is the latest row whose
 * effective_from is on or before the month's last day. `campus_id` is the campus that pays them.
 */
export const staffSalaryProfiles = pgTable(
  'staff_salary_profiles',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    userId: uuid('user_id').notNull(),
    structureId: uuid('structure_id'),
    basicMinor: integer('basic_minor').notNull(),
    /** { [componentId]: { amountMinor?: number, bps?: number } }: this person's own amount or rate. */
    overrides: jsonb('overrides').notNull().default(sql`'{}'::jsonb`),
    bankName: text('bank_name'),
    /** Sealed with the person's key (SecretBox.sealPii), like phone numbers. */
    iban: text('iban'),
    effectiveFrom: date('effective_from').notNull(),
    note: text('note'),
    /** NULL = carried over from the old staff profile salary by the migration. */
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('staff_salary_profiles_tenant_id_key').on(t.institutionId, t.id),
    memberFk(t, t.userId),
    memberFk(t, t.createdBy),
    tenantFk(t, t.structureId, salaryStructures),
    check('staff_salary_profiles_basic', sql`${t.basicMinor} >= 0`),
    index('staff_salary_profiles_user_idx').on(t.institutionId, t.userId, t.effectiveFrom),
  ],
);

/** Slabs the accountant enters. Empty by default: Edura never assumes a tax rate. */
export const taxTables = pgTable(
  'tax_tables',
  {
    institutionId: tenantCol(),
    id: idCol(),
    name: text('name').notNull(),
    /** annual: the month's taxable pay x 12 is looked up and the tax / 12; monthly: used as is. */
    basis: text('basis').notNull().default('annual'),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.id] }),
    unique('tax_tables_tenant_id_key').on(t.institutionId, t.id),
    check('tax_tables_basis', sql`${t.basis} in ('annual', 'monthly')`),
    check(
      'tax_tables_dates',
      sql`${t.effectiveTo} is null or ${t.effectiveTo} >= ${t.effectiveFrom}`,
    ),
  ],
);

export const taxSlabs = pgTable(
  'tax_slabs',
  {
    institutionId: tenantCol(),
    taxTableId: uuid('tax_table_id').notNull(),
    fromMinor: bigint('from_minor', { mode: 'number' }).notNull(),
    fixedMinor: bigint('fixed_minor', { mode: 'number' }).notNull().default(0),
    bps: integer('bps').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.taxTableId, t.fromMinor] }),
    tenantFk(t, t.taxTableId, taxTables),
    check('tax_slabs_amounts', sql`${t.fromMinor} >= 0 and ${t.fixedMinor} >= 0`),
    check('tax_slabs_bps', sql`${t.bps} between 0 and 10000`),
  ],
);

/** One row per institute: how a day's pay is worked out and how amounts are shown. */
export const payrollSettings = pgTable('payroll_settings', {
  institutionId: tenantCol().primaryKey(),
  /** Days a month's pay is divided by for day rates; NULL = the calendar days of that month. */
  dayDivisor: smallint('day_divisor'),
  /** The day of the month salaries are paid (shown on payslips and the dashboard). */
  payDay: smallint('pay_day').notNull().default(1),
  /** Show paisa on payslips (false: rounded to the rupee for display only; stored figures never change). */
  showPaisa: boolean('show_paisa').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const staffLoans = pgTable(
  'staff_loans',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    principalMinor: integer('principal_minor').notNull(),
    installments: smallint('installments').notNull(),
    startPeriod: text('start_period').notNull(),
    status: text('status').notNull().default('active'),
    reason: text('reason'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('staff_loans_tenant_id_key').on(t.institutionId, t.id),
    unique('staff_loans_idempotency_key').on(t.institutionId, t.idempotencyKey),
    memberFk(t, t.userId),
    memberFk(t, t.createdBy),
    check('staff_loans_kind', sql`${t.kind} in ('loan', 'advance')`),
    check('staff_loans_status', sql`${t.status} in ('active', 'settled', 'cancelled')`),
    check('staff_loans_principal', sql`${t.principalMinor} > 0`),
    check('staff_loans_installments', sql`${t.installments} between 1 and 120`),
    check('staff_loans_period', sql`${t.startPeriod} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
  ],
);

/** The repayment schedule. `deducted` is set when the run that took it is approved and locked. */
export const staffLoanInstallments = pgTable(
  'staff_loan_installments',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    loanId: uuid('loan_id').notNull(),
    seq: smallint('seq').notNull(),
    period: text('period').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    status: text('status').notNull().default('scheduled'),
    deductedRunId: uuid('deducted_run_id'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('staff_loan_installments_tenant_id_key').on(t.institutionId, t.id),
    unique('staff_loan_installments_seq_key').on(t.loanId, t.seq),
    tenantFk(t, t.loanId, staffLoans),
    check(
      'staff_loan_installments_status',
      sql`${t.status} in ('scheduled', 'deducted', 'skipped', 'settled')`,
    ),
    check('staff_loan_installments_amount', sql`${t.amountMinor} > 0`),
    index('staff_loan_installments_due_idx').on(t.institutionId, t.period, t.status),
  ],
);

/** A request to skip a month or settle early. It takes effect only when its approval is granted. */
export const staffLoanEvents = pgTable(
  'staff_loan_events',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    loanId: uuid('loan_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('pending'),
    /** skip: { installmentId }. settle: { mode: 'deduct' | 'cash', period?, method?, reference?, paidOn? }. */
    payload: jsonb('payload').notNull(),
    reason: text('reason').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    decidedNote: text('decided_note'),
    createdAt: createdAt(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('staff_loan_events_tenant_id_key').on(t.institutionId, t.id),
    tenantFk(t, t.loanId, staffLoans),
    memberFk(t, t.requestedBy),
    check('staff_loan_events_kind', sql`${t.kind} in ('skip', 'settle')`),
    check('staff_loan_events_status', sql`${t.status} in ('pending', 'applied', 'rejected')`),
  ],
);

/**
 * One payroll run: a campus's pay for one month (or an ADJUSTMENT run that corrects a locked one).
 * Once locked (approved) a trigger refuses every change except the single approved -> paid step.
 */
export const payrollRuns = pgTable(
  'payroll_runs',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    kind: text('kind').notNull().default('regular'),
    period: text('period').notNull(),
    adjustsRunId: uuid('adjusts_run_id'),
    status: text('status').notNull().default('draft'),
    note: text('note'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    calculatedAt: timestamp('calculated_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by'),
    approvalRequestId: uuid('approval_request_id'),
    rejectedReason: text('rejected_reason'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paidBy: uuid('paid_by'),
    staffCount: integer('staff_count').notNull().default(0),
    grossMinor: bigint('gross_minor', { mode: 'number' }).notNull().default(0),
    deductionsMinor: bigint('deductions_minor', { mode: 'number' }).notNull().default(0),
    netMinor: bigint('net_minor', { mode: 'number' }).notNull().default(0),
    taxMinor: bigint('tax_minor', { mode: 'number' }).notNull().default(0),
    ledgerEntryIds: uuid('ledger_entry_ids').array().notNull().default(sql`'{}'`),
    /** What the figures were calculated with: day divisor, days in month, tax table and slabs used. */
    basis: jsonb('basis').notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('payroll_runs_tenant_id_key').on(t.institutionId, t.id),
    unique('payroll_runs_idempotency_key').on(t.institutionId, t.idempotencyKey),
    foreignKey({
      columns: [t.institutionId, t.adjustsRunId],
      foreignColumns: [t.institutionId, t.id],
    }),
    memberFk(t, t.createdBy),
    check('payroll_runs_kind', sql`${t.kind} in ('regular', 'adjustment')`),
    check(
      'payroll_runs_status',
      sql`${t.status} in ('draft', 'submitted', 'approved', 'paid', 'discarded')`,
    ),
    check('payroll_runs_period', sql`${t.period} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check(
      'payroll_runs_adjusts',
      sql`(${t.kind} = 'adjustment') = (${t.adjustsRunId} is not null)`,
    ),
    check(
      'payroll_runs_locked',
      sql`(${t.status} in ('approved', 'paid')) = (${t.lockedAt} is not null)`,
    ),
    // One regular run per campus per month. A discarded draft frees the month again.
    uniqueIndex('payroll_runs_one_per_campus_month')
      .on(t.institutionId, t.campusId, t.period)
      .where(sql`${t.kind} = 'regular' and ${t.status} <> 'discarded'`),
    index('payroll_runs_period_idx').on(t.institutionId, t.period),
  ],
);

/** One person's payslip in a run: identity and money as they were when the run was calculated. */
export const payrollSlips = pgTable(
  'payroll_slips',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    runId: uuid('run_id').notNull(),
    userId: uuid('user_id').notNull(),
    profileId: uuid('profile_id'),
    name: text('name').notNull(),
    employeeId: text('employee_id'),
    designation: text('designation'),
    department: text('department'),
    bankName: text('bank_name'),
    iban: text('iban'),
    basicMinor: integer('basic_minor').notNull(),
    grossMinor: integer('gross_minor').notNull(),
    deductionsMinor: integer('deductions_minor').notNull(),
    netMinor: integer('net_minor').notNull(),
    taxableMinor: integer('taxable_minor').notNull().default(0),
    taxMinor: integer('tax_minor').notNull().default(0),
    warnings: text('warnings').array().notNull().default(sql`'{}'`),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('payroll_slips_tenant_id_key').on(t.institutionId, t.id),
    unique('payroll_slips_run_user_key').on(t.runId, t.userId),
    tenantFk(t, t.runId, payrollRuns),
    memberFk(t, t.userId),
    index('payroll_slips_user_idx').on(t.institutionId, t.userId),
  ],
);

export const payrollLines = pgTable(
  'payroll_lines',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    runId: uuid('run_id').notNull(),
    slipId: uuid('slip_id').notNull(),
    componentId: uuid('component_id'),
    loanInstallmentId: uuid('loan_installment_id'),
    kind: text('kind').notNull(),
    calc: text('calc').notNull(),
    label: text('label').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    units: numeric('units', { precision: 6, scale: 1 }),
    rateMinor: integer('rate_minor'),
    taxable: boolean('taxable').notNull().default(false),
    explanation: text('explanation').notNull(),
    position: smallint('position').notNull().default(0),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    tenantFk(t, t.runId, payrollRuns),
    tenantFk(t, t.slipId, payrollSlips),
    check('payroll_lines_kind', sql`${t.kind} in ('earning', 'deduction')`),
    check('payroll_lines_amount', sql`${t.amountMinor} >= 0`),
    index('payroll_lines_slip_idx').on(t.slipId),
  ],
);

/** Append-only: one payment per payslip, for exactly its net pay. */
export const payrollPayments = pgTable(
  'payroll_payments',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    runId: uuid('run_id').notNull(),
    slipId: uuid('slip_id').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    method: text('method').notNull(),
    reference: text('reference'),
    paidOn: date('paid_on').notNull(),
    recordedBy: uuid('recorded_by').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('payroll_payments_slip_key').on(t.slipId),
    unique('payroll_payments_idempotency_key').on(t.institutionId, t.idempotencyKey),
    tenantFk(t, t.runId, payrollRuns),
    tenantFk(t, t.slipId, payrollSlips),
    memberFk(t, t.recordedBy),
    check('payroll_payments_amount', sql`${t.amountMinor} > 0`),
    check(
      'payroll_payments_method',
      sql`${t.method} in ('cash', 'bank_transfer', 'mobile_wallet', 'cheque', 'other')`,
    ),
  ],
);
