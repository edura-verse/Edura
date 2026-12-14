import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  campusCol,
  campusFk,
  createdAt,
  idCol,
  tenantCol,
  tenantFk,
} from '../../../platform/db/columns.js';
import { students } from '../../people/infrastructure/schema.js';
import { DEFAULT_SOURCES } from '../domain/rules.js';

/** The terminal flags of a stage; an `open` stage is any step on the way. */
export const STAGE_KINDS = ['open', 'approved', 'rejected', 'withdrawn', 'enrolled'] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

/** One row per organization: how the admission desk is set up. */
export const admissionSettings = pgTable('admission_settings', {
  institutionId: tenantCol().primaryKey(),
  /** On: an approve / reject decision needs a second person (approval kind admission_decision). */
  decisionApproval: boolean('decision_approval').notNull().default(false),
  /** Off by default: nobody can write to an organization from the public form until it is opened. */
  publicFormEnabled: boolean('public_form_enabled').notNull().default(false),
  sources: text('sources')
    .array()
    .notNull()
    .default(sql.raw(`'{${DEFAULT_SOURCES.map((x) => `"${x}"`).join(',')}}'`)),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** The configurable, ordered steps an enquiry moves through (os-s5). */
export const admissionStages = pgTable(
  'admission_stages',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    position: smallint('position').notNull(),
    kind: text('kind').notNull().default('open'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    unique('admission_stages_key').on(t.institutionId, t.key),
    unique('admission_stages_tenant_id_key').on(t.institutionId, t.id),
    check(
      'admission_stages_kind',
      sql`${t.kind} in ('open', 'approved', 'rejected', 'withdrawn', 'enrolled')`,
    ),
  ],
);

/**
 * A family's interest in a place. Not an account: nothing here signs in. The guardian's phone and
 * the child's B-form number are sealed (AES-GCM); the *_hash columns are keyed blind indexes so
 * duplicates can be found without storing either in the clear.
 */
export const enquiries = pgTable(
  'enquiries',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol().primaryKey(),
    childName: text('child_name').notNull(),
    dateOfBirth: date('date_of_birth'),
    gender: text('gender'),
    bForm: text('b_form'),
    bFormHash: text('b_form_hash'),
    desiredClass: text('desired_class'),
    source: text('source').notNull(),
    guardianName: text('guardian_name').notNull(),
    guardianPhone: text('guardian_phone').notNull(),
    guardianPhoneHash: text('guardian_phone_hash').notNull(),
    guardianEmail: text('guardian_email'),
    stageId: uuid('stage_id').notNull(),
    /** The officer who owns the follow-up (a member of this organization). */
    ownerUserId: uuid('owner_user_id'),
    nextFollowUpOn: date('next_follow_up_on'),
    /** A decision waiting for its approval (decision approval on). */
    proposedDecision: text('proposed_decision'),
    proposedReason: text('proposed_reason'),
    proposedBy: uuid('proposed_by'),
    decision: text('decision'),
    decisionNote: text('decision_note'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** Set once, in the same transaction that creates the student: one enquiry, one student. */
    studentId: uuid('student_id'),
    enrolKey: uuid('enrol_key'),
    enrolledAt: timestamp('enrolled_at', { withTimezone: true }),
    mergedInto: uuid('merged_into'),
    mergedAt: timestamp('merged_at', { withTimezone: true }),
    /** A repeat of the same create request returns the first row instead of making a second. */
    idempotencyKey: uuid('idempotency_key'),
    submittedVia: text('submitted_via').notNull().default('staff'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    tenantFk(t, t.stageId, admissionStages),
    foreignKey({
      columns: [t.institutionId, t.studentId],
      foreignColumns: [students.institutionId, students.userId],
    }).onDelete('set null'),
    unique('enquiries_tenant_id_key').on(t.institutionId, t.id),
    unique('enquiries_student_key').on(t.institutionId, t.studentId),
    unique('enquiries_enrol_key').on(t.institutionId, t.enrolKey),
    unique('enquiries_idempotency_key').on(t.institutionId, t.idempotencyKey),
    index('enquiries_stage_idx').on(t.institutionId, t.stageId),
    index('enquiries_phone_idx').on(t.institutionId, t.guardianPhoneHash),
    index('enquiries_bform_idx').on(t.institutionId, t.bFormHash),
    index('enquiries_created_idx').on(t.institutionId, t.createdAt),
    check(
      'enquiries_gender',
      sql`${t.gender} is null or ${t.gender} in ('male', 'female', 'other')`,
    ),
    check('enquiries_via', sql`${t.submittedVia} in ('staff', 'public')`),
    check(
      'enquiries_proposed',
      sql`${t.proposedDecision} is null or ${t.proposedDecision} in ('approve', 'reject')`,
    ),
    check(
      'enquiries_decision',
      sql`${t.decision} is null or ${t.decision} in ('approved', 'rejected')`,
    ),
  ],
);

/** Append-only history of an enquiry: notes, calls, visits, stage changes. REVOKE UPDATE, DELETE. */
export const enquiryActivities = pgTable(
  'enquiry_activities',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol().primaryKey(),
    enquiryId: uuid('enquiry_id').notNull(),
    kind: text('kind').notNull(),
    body: text('body'),
    fromStageId: uuid('from_stage_id'),
    toStageId: uuid('to_stage_id'),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Null for what the public form wrote. */
    actorUserId: uuid('actor_user_id'),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    tenantFk(t, t.enquiryId, enquiries),
    index('enquiry_activities_enquiry_idx').on(t.institutionId, t.enquiryId, t.createdAt),
    check(
      'enquiry_activities_kind',
      sql`${t.kind} in ('created', 'note', 'call', 'visit', 'whatsapp', 'stage_change', 'follow_up', 'assessment', 'decision', 'document', 'merge', 'enrolled')`,
    ),
  ],
);

/** A scanned B-form, a previous result card, a photo. Bytes live in the file store. */
export const enquiryDocuments = pgTable(
  'enquiry_documents',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol().primaryKey(),
    enquiryId: uuid('enquiry_id').notNull(),
    docType: text('doc_type').notNull(),
    kind: text('kind').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    originalName: text('original_name').notNull(),
    storageKey: text('storage_key').notNull(),
    uploadedBy: uuid('uploaded_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    campusFk(t),
    tenantFk(t, t.enquiryId, enquiries),
    index('enquiry_documents_enquiry_idx').on(t.institutionId, t.enquiryId),
    check(
      'enquiry_documents_type',
      sql`${t.docType} in ('b_form', 'birth_certificate', 'previous_result', 'photo', 'other')`,
    ),
    check('enquiry_documents_kind', sql`${t.kind} in ('image', 'pdf')`),
    check('enquiry_documents_size', sql`${t.sizeBytes} > 0`),
  ],
);

/** An entrance test or interview: subject scores and a result. */
export const admissionAssessments = pgTable(
  'admission_assessments',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol().primaryKey(),
    enquiryId: uuid('enquiry_id').notNull(),
    heldOn: date('held_on').notNull(),
    assessorUserId: uuid('assessor_user_id'),
    scores: jsonb('scores')
      .$type<{ subject: string; score: number; outOf: number }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    result: text('result').notNull().default('pending'),
    notes: text('notes'),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    campusFk(t),
    tenantFk(t, t.enquiryId, enquiries),
    index('admission_assessments_enquiry_idx').on(t.institutionId, t.enquiryId),
    check(
      'admission_assessments_result',
      sql`${t.result} in ('pending', 'pass', 'fail', 'waitlist')`,
    ),
  ],
);
