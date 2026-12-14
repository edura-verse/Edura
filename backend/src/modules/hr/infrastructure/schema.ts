import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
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
import { files } from '../../files/infrastructure/schema.js';

// Stage 3 (HR). Employment records, emergency contacts and documents are organization level (a staff
// member may work at several campuses, like staff_profiles). Leave applications and the days they
// cover belong to a campus (campus RLS) so a Campus Administrator approves only their own campus.

/** One row per staff member who has an employment record (no row = active, nothing recorded yet). */
export const hrEmployment = pgTable(
  'hr_employment',
  {
    institutionId: tenantCol(),
    userId: uuid('user_id').notNull(),
    contractType: text('contract_type'),
    contractStart: date('contract_start'),
    contractEnd: date('contract_end'),
    probationEnd: date('probation_end'),
    status: text('status').notNull().default('active'),
    reportingManagerUserId: uuid('reporting_manager_user_id'),
    exitKind: text('exit_kind'),
    exitReason: text('exit_reason'),
    noticeGivenOn: date('notice_given_on'),
    lastWorkingDay: date('last_working_day'),
    exitedOn: date('exited_on'),
    /** Payroll's cue to pay the final settlement; set when the exit is completed. */
    finalSettlement: boolean('final_settlement').notNull().default(false),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.institutionId, t.userId] }),
    memberFk(t, t.userId),
    memberFk(t, t.reportingManagerUserId),
    check('hr_employment_status', sql`${t.status} in ('active', 'probation', 'notice', 'exited')`),
    check(
      'hr_employment_contract_type',
      sql`${t.contractType} is null or ${t.contractType} in ('permanent', 'fixed_term', 'part_time', 'visiting')`,
    ),
    check(
      'hr_employment_exit_kind',
      sql`${t.exitKind} is null or ${t.exitKind} in ('resignation', 'termination', 'retirement', 'end_of_contract')`,
    ),
    check(
      'hr_employment_exit_state',
      sql`(${t.status} in ('notice', 'exited')) = (${t.exitKind} is not null)`,
    ),
    check(
      'hr_employment_contract_dates',
      sql`${t.contractEnd} is null or ${t.contractStart} is null or ${t.contractEnd} >= ${t.contractStart}`,
    ),
    check('hr_employment_exited_on', sql`(${t.status} = 'exited') = (${t.exitedOn} is not null)`),
  ],
);

/** Every change of designation or department (the current values stay on staff_profiles). */
export const hrDesignationHistory = pgTable(
  'hr_designation_history',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    designation: text('designation'),
    department: text('department'),
    effectiveFrom: date('effective_from').notNull(),
    recordedBy: uuid('recorded_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    memberFk(t, t.userId),
    index('hr_designation_history_user').on(t.institutionId, t.userId),
  ],
);

export const hrEmergencyContacts = pgTable(
  'hr_emergency_contacts',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    name: text('name').notNull(),
    relationship: text('relationship').notNull(),
    /** Sealed with SecretBox.sealPii, like every other contact number. */
    phone: text('phone').notNull(),
    createdAt: createdAt(),
  },
  (t) => [memberFk(t, t.userId), index('hr_emergency_contacts_user').on(t.institutionId, t.userId)],
);

export const hrDocuments = pgTable(
  'hr_documents',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    docType: text('doc_type').notNull(),
    title: text('title').notNull(),
    fileId: uuid('file_id').notNull(),
    uploadedBy: uuid('uploaded_by').notNull(),
    createdAt: createdAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    memberFk(t, t.userId),
    memberFk(t, t.uploadedBy),
    foreignKey({
      columns: [t.institutionId, t.fileId],
      foreignColumns: [files.institutionId, files.id],
    }),
    check('hr_documents_type', sql`${t.docType} in ('cnic', 'degree', 'contract', 'other')`),
    index('hr_documents_user').on(t.institutionId, t.userId),
  ],
);

/** The exit checklist of one staff member, made when the exit starts (one row per provider + manual items). */
export const hrClearanceItems = pgTable(
  'hr_clearance_items',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('pending'),
    /** What the last check found ("2 books not returned"), or the note for a manual item. */
    detail: text('detail'),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    memberFk(t, t.userId),
    unique('hr_clearance_items_key').on(t.institutionId, t.userId, t.key),
    check('hr_clearance_items_kind', sql`${t.kind} in ('auto', 'manual')`),
    check('hr_clearance_items_status', sql`${t.status} in ('pending', 'cleared', 'waived')`),
  ],
);

/** What a staff member may take off, per kind of leave. null annual days = no limit (e.g. unpaid). */
export const leaveTypes = pgTable(
  'leave_types',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    paid: boolean('paid').notNull().default(true),
    annualDays: numeric('annual_days', { precision: 5, scale: 1 }),
    carryForwardMax: numeric('carry_forward_max', { precision: 5, scale: 1 })
      .notNull()
      .default('0'),
    halfDayAllowed: boolean('half_day_allowed').notNull().default(true),
    /** A document (e.g. a medical certificate) is needed once the leave is longer than this many days. */
    documentAfterDays: integer('document_after_days'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('leave_types_key').on(t.institutionId, t.key),
    unique('leave_types_tenant_id_key').on(t.institutionId, t.id),
    check(
      'leave_types_days',
      sql`(${t.annualDays} is null or (${t.annualDays} >= 0 and ${t.annualDays} * 2 = floor(${t.annualDays} * 2)))
        and ${t.carryForwardMax} >= 0 and ${t.carryForwardMax} * 2 = floor(${t.carryForwardMax} * 2)`,
    ),
    check('leave_types_doc', sql`${t.documentAfterDays} is null or ${t.documentAfterDays} >= 0`),
  ],
);

/**
 * Append-only: a balance is the SUM of its rows (per person, type and year). Corrections are new rows.
 * accrual and carry_forward appear once per person, type and year (unique indexes below).
 */
export const leaveLedger = pgTable(
  'leave_ledger',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    leaveTypeId: uuid('leave_type_id').notNull(),
    year: smallint('year').notNull(),
    kind: text('kind').notNull(),
    days: numeric('days', { precision: 5, scale: 1 }).notNull(),
    applicationId: uuid('application_id'),
    note: text('note'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [
    memberFk(t, t.userId),
    tenantFk(t, t.leaveTypeId, leaveTypes),
    check(
      'leave_ledger_kind',
      sql`${t.kind} in ('accrual', 'carry_forward', 'used', 'returned', 'adjustment')`,
    ),
    check(
      'leave_ledger_sign',
      sql`(${t.kind} in ('accrual', 'carry_forward', 'returned') and ${t.days} >= 0) or (${t.kind} = 'used' and ${t.days} <= 0) or ${t.kind} = 'adjustment'`,
    ),
    check('leave_ledger_half', sql`${t.days} * 2 = floor(${t.days} * 2)`),
    uniqueIndex('leave_ledger_accrual_once')
      .on(t.institutionId, t.userId, t.leaveTypeId, t.year)
      .where(sql`${t.kind} = 'accrual'`),
    uniqueIndex('leave_ledger_carry_once')
      .on(t.institutionId, t.userId, t.leaveTypeId, t.year)
      .where(sql`${t.kind} = 'carry_forward'`),
    index('leave_ledger_user').on(t.institutionId, t.userId, t.year),
  ],
);

export const leaveApplications = pgTable(
  'leave_applications',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol().primaryKey(),
    userId: uuid('user_id').notNull(),
    leaveTypeId: uuid('leave_type_id').notNull(),
    fromDate: date('from_date').notNull(),
    toDate: date('to_date').notNull(),
    halfDay: boolean('half_day').notNull().default(false),
    /** Working days covered (0.5 steps), worked out by the backend. */
    days: numeric('days', { precision: 5, scale: 1 }).notNull(),
    reason: text('reason'),
    documentFileId: uuid('document_file_id'),
    status: text('status').notNull().default('pending'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    idempotencyKey: uuid('idempotency_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    memberFk(t, t.userId),
    memberFk(t, t.decidedBy),
    tenantFk(t, t.leaveTypeId, leaveTypes),
    foreignKey({
      columns: [t.institutionId, t.documentFileId],
      foreignColumns: [files.institutionId, files.id],
    }),
    unique('leave_applications_tenant_id_key').on(t.institutionId, t.id),
    unique('leave_applications_idem').on(t.institutionId, t.idempotencyKey),
    check(
      'leave_applications_status',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'cancelled')`,
    ),
    check('leave_applications_dates', sql`${t.toDate} >= ${t.fromDate}`),
    check(
      'leave_applications_one_year',
      sql`extract(year from ${t.fromDate}) = extract(year from ${t.toDate})`,
    ),
    check('leave_applications_half', sql`not ${t.halfDay} or ${t.fromDate} = ${t.toDate}`),
    check('leave_applications_days', sql`${t.days} > 0 and ${t.days} * 2 = floor(${t.days} * 2)`),
    index('leave_applications_user').on(t.institutionId, t.userId, t.fromDate),
    index('leave_applications_status').on(t.institutionId, t.status, t.fromDate),
  ],
);

/**
 * One row per working day a pending or approved application covers. The unique (person, date)
 * makes overlapping leave impossible even for two simultaneous requests; rows are deleted when the
 * application is rejected or cancelled. Payroll counts only the days of approved applications.
 */
export const leaveDays = pgTable(
  'leave_days',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    applicationId: uuid('application_id').notNull(),
    userId: uuid('user_id').notNull(),
    onDate: date('on_date').notNull(),
    fraction: numeric('fraction', { precision: 2, scale: 1 }).notNull().default('1.0'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.applicationId, t.onDate] }),
    tenantFk(t, t.applicationId, leaveApplications),
    unique('leave_days_user_date').on(t.institutionId, t.userId, t.onDate),
    check('leave_days_fraction', sql`${t.fraction} in (0.5, 1.0)`),
    index('leave_days_user').on(t.institutionId, t.userId, t.onDate),
  ],
);

export const appraisalCycles = pgTable(
  'appraisal_cycles',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    name: text('name').notNull(),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    status: text('status').notNull().default('draft'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    unique('appraisal_cycles_tenant_id_key').on(t.institutionId, t.id),
    check('appraisal_cycles_status', sql`${t.status} in ('draft', 'open', 'closed')`),
    check('appraisal_cycles_period', sql`${t.periodEnd} >= ${t.periodStart}`),
  ],
);

/** Weights are basis points and add up to 10 000 (100%) before a cycle can open; only a draft cycle's criteria change. */
export const appraisalCriteria = pgTable(
  'appraisal_criteria',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    cycleId: uuid('cycle_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    weightBps: integer('weight_bps').notNull(),
    position: smallint('position').notNull().default(0),
  },
  (t) => [
    tenantFk(t, t.cycleId, appraisalCycles),
    unique('appraisal_criteria_tenant_id_key').on(t.institutionId, t.id),
    check('appraisal_criteria_weight', sql`${t.weightBps} between 1 and 10000`),
  ],
);

export const appraisals = pgTable(
  'appraisals',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    cycleId: uuid('cycle_id').notNull(),
    staffUserId: uuid('staff_user_id').notNull(),
    reviewerUserId: uuid('reviewer_user_id'),
    status: text('status').notNull().default('self_pending'),
    selfComment: text('self_comment'),
    reviewerComment: text('reviewer_comment'),
    selfSubmittedAt: timestamp('self_submitted_at', { withTimezone: true }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    /** The supervisor's weighted score in basis points of the maximum (10 000 = top marks). */
    finalScoreBps: integer('final_score_bps'),
    /** Set when the cycle closes; a trigger then refuses every change. */
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    tenantFk(t, t.cycleId, appraisalCycles),
    memberFk(t, t.staffUserId),
    memberFk(t, t.reviewerUserId),
    unique('appraisals_tenant_id_key').on(t.institutionId, t.id),
    unique('appraisals_cycle_staff').on(t.cycleId, t.staffUserId),
    check('appraisals_status', sql`${t.status} in ('self_pending', 'review_pending', 'completed')`),
    check(
      'appraisals_score',
      sql`${t.finalScoreBps} is null or ${t.finalScoreBps} between 0 and 10000`,
    ),
    index('appraisals_staff').on(t.institutionId, t.staffUserId),
  ],
);

export const appraisalRatings = pgTable(
  'appraisal_ratings',
  {
    institutionId: tenantCol(),
    appraisalId: uuid('appraisal_id').notNull(),
    criterionId: uuid('criterion_id').notNull(),
    party: text('party').notNull(),
    rating: smallint('rating').notNull(),
    comment: text('comment'),
    /** A link to the work that backs the rating (a document, a folder); http(s) only. */
    evidenceUrl: text('evidence_url'),
  },
  (t) => [
    primaryKey({ columns: [t.appraisalId, t.criterionId, t.party] }),
    tenantFk(t, t.appraisalId, appraisals),
    tenantFk(t, t.criterionId, appraisalCriteria),
    check('appraisal_ratings_party', sql`${t.party} in ('self', 'reviewer')`),
    check('appraisal_ratings_rating', sql`${t.rating} between 1 and 5`),
    check(
      'appraisal_ratings_evidence',
      sql`${t.evidenceUrl} is null or ${t.evidenceUrl} ~* '^https?://'`,
    ),
  ],
);
