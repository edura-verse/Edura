import { randomUUID } from 'node:crypto';
import { type SQL, sql } from 'drizzle-orm';
import type { SecretBox } from '../../../platform/crypto/secretbox.js';
import type { Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { blindIndex, childDobProblem, formatBForm, normBForm } from '../domain/rules.js';

/** Sealing and blind-indexing of the two sensitive enquiry fields (phone, B-form). */
export class EnquiryCrypto {
  private readonly key: Buffer;
  constructor(private readonly box: SecretBox) {
    this.key = box.derive('admissions:dedup:v1');
  }
  seal(inst: string, enquiryId: string, v: string | null) {
    return v ? this.box.sealPii(v, inst, enquiryId) : null;
  }
  open(inst: string, enquiryId: string, v: string | null) {
    return v ? this.box.openPii(v, inst, enquiryId) : null;
  }
  phoneHash(inst: string, phone: string) {
    return blindIndex(this.key, inst, 'phone', phone);
  }
  bFormHash(inst: string, digits: string) {
    return blindIndex(this.key, inst, 'bform', digits);
  }
}

export interface NewEnquiry {
  childName: string;
  dateOfBirth?: string | null;
  gender?: 'male' | 'female' | 'other' | null;
  bForm?: string | null;
  desiredClass?: string | null;
  source: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail?: string | null;
  ownerUserId?: string | null;
  nextFollowUpOn?: string | null;
  note?: string | null;
  idempotencyKey?: string | null;
}

/** The B-form as 13 digits, or an error naming the field. */
export function bFormDigits(v: string | null | undefined): string | null {
  if (!v) return null;
  const d = normBForm(v);
  if (!d)
    throw new AppError('VALIDATION_FAILED', [
      { path: 'bForm', message: 'a B-form number has 13 digits, like 12345-1234567-1' },
    ]);
  return d;
}

/**
 * The date rules of every way an enquiry is written (staff form, public form, edit, timeline). Pass
 * only what is being set: a value left as it was is not checked again, so an old enquiry whose
 * follow-up is now overdue can still be edited.
 */
export async function assertEnquiryDates(
  tx: Tx,
  d: { dateOfBirth?: string | null; nextFollowUpOn?: string | null },
) {
  if (!d.dateOfBirth && !d.nextFollowUpOn) return;
  const today = await todayFor(tx);
  const issues: { path: string; message: string }[] = [];
  const dob = d.dateOfBirth ? childDobProblem(d.dateOfBirth, today) : null;
  if (dob) issues.push({ path: 'dateOfBirth', message: dob });
  if (d.nextFollowUpOn && d.nextFollowUpOn < today)
    issues.push({ path: 'nextFollowUpOn', message: 'choose today or a later day' });
  if (issues.length) throw new AppError('VALIDATION_FAILED', issues);
}

export interface Writer {
  userId: string | null;
  via: 'staff' | 'public';
}

/**
 * Inserts one enquiry, its first activity (and the note, if any). The caller has already set the
 * campus in the transaction and checked the source. A repeat of `idempotencyKey` returns the first
 * row and writes nothing.
 */
export async function insertEnquiry(
  tx: Tx,
  crypto: EnquiryCrypto,
  ctx: { institutionId: string; campusId: string; stageId: string },
  who: Writer,
  input: NewEnquiry,
): Promise<{ id: string; replay: boolean }> {
  const id = randomUUID();
  const inst = ctx.institutionId;
  const digits = bFormDigits(input.bForm);
  await assertEnquiryDates(tx, input);
  const r = await tx.execute<{ id: string }>(sql`
    insert into enquiries (institution_id, campus_id, id, child_name, date_of_birth, gender, b_form, b_form_hash,
      desired_class, source, guardian_name, guardian_phone, guardian_phone_hash, guardian_email, stage_id,
      owner_user_id, next_follow_up_on, idempotency_key, submitted_via, created_by)
    values (${inst}, ${ctx.campusId}, ${id}, ${input.childName}, ${input.dateOfBirth ?? null}, ${input.gender ?? null},
      ${crypto.seal(inst, id, digits)}, ${digits ? crypto.bFormHash(inst, digits) : null},
      ${input.desiredClass ?? null}, ${input.source}, ${input.guardianName},
      ${crypto.seal(inst, id, input.guardianPhone)}, ${crypto.phoneHash(inst, input.guardianPhone)},
      ${input.guardianEmail?.toLowerCase() ?? null}, ${ctx.stageId}, ${input.ownerUserId ?? null},
      ${input.nextFollowUpOn ?? null}, ${input.idempotencyKey ?? null}, ${who.via}, ${who.userId})
    on conflict (institution_id, idempotency_key) do nothing
    returning id`);
  if (!r.rows.length) {
    const [first] = (
      await tx.execute<{ id: string }>(
        sql`select id from enquiries where idempotency_key = ${input.idempotencyKey ?? null}`,
      )
    ).rows;
    if (!first) throw new AppError('RESOURCE_CONFLICT');
    return { id: first.id, replay: true };
  }
  await addActivity(tx, { institutionId: inst, campusId: ctx.campusId }, id, who.userId, {
    kind: 'created',
    body: who.via === 'public' ? 'Submitted through the public enquiry form' : 'Enquiry added',
    toStageId: ctx.stageId,
  });
  if (input.note)
    await addActivity(tx, { institutionId: inst, campusId: ctx.campusId }, id, who.userId, {
      kind: 'note',
      body: input.note,
    });
  return { id, replay: false };
}

export interface ActivityInput {
  kind: string;
  body?: string | null;
  fromStageId?: string | null;
  toStageId?: string | null;
  meta?: Record<string, unknown>;
}

/** Append-only: the table cannot be updated or deleted by the application role. */
export async function addActivity(
  tx: Tx,
  where: { institutionId: string; campusId: string },
  enquiryId: string,
  actor: string | null,
  a: ActivityInput,
) {
  await tx.execute(sql`
    insert into enquiry_activities (institution_id, campus_id, enquiry_id, kind, body, from_stage_id, to_stage_id, meta, actor_user_id)
    values (${where.institutionId}, ${where.campusId}, ${enquiryId}, ${a.kind}, ${a.body ?? null},
      ${a.fromStageId ?? null}, ${a.toStageId ?? null}, ${JSON.stringify(a.meta ?? {})}::jsonb, ${actor})`);
}

export type EnquiryRow = {
  id: string;
  campus_id: string;
  child_name: string;
  date_of_birth: string | null;
  gender: string | null;
  b_form: string | null;
  b_form_hash: string | null;
  desired_class: string | null;
  source: string;
  guardian_name: string;
  guardian_phone: string;
  guardian_phone_hash: string;
  guardian_email: string | null;
  stage_id: string;
  stage_name: string;
  stage_kind: string;
  owner_user_id: string | null;
  owner_name: string | null;
  campus_name: string | null;
  next_follow_up_on: string | null;
  proposed_decision: string | null;
  proposed_reason: string | null;
  decision: string | null;
  decision_note: string | null;
  decided_at: string | null;
  student_id: string | null;
  enrolled_at: string | null;
  merged_into: string | null;
  submitted_via: string;
  created_at: string;
  updated_at: string;
  overdue: boolean;
};

export const ref = (id: string) => `ENQ-${id.slice(-6).toUpperCase()}`;

/** The columns every enquiry read needs, joined to stage, campus and owner. `today` is the institute's date. */
export const SELECT_ENQUIRY = (today: string): SQL => sql`
  select e.id, e.campus_id, e.child_name, e.date_of_birth::text, e.gender, e.b_form, e.b_form_hash, e.desired_class,
    e.source, e.guardian_name, e.guardian_phone, e.guardian_phone_hash, e.guardian_email, e.stage_id,
    s.name as stage_name, s.kind as stage_kind, e.owner_user_id, uo.display_name as owner_name,
    c.name as campus_name, e.next_follow_up_on::text, e.proposed_decision, e.proposed_reason, e.decision,
    e.decision_note, e.decided_at::text, e.student_id, e.enrolled_at::text, e.merged_into,
    e.submitted_via, e.created_at::text, e.updated_at::text,
    (e.next_follow_up_on is not null and e.next_follow_up_on < ${today}::date and s.kind = 'open') as overdue
  from enquiries e
  join admission_stages s on s.institution_id = e.institution_id and s.id = e.stage_id
  join campuses c on c.institution_id = e.institution_id and c.id = e.campus_id
  left join users uo on uo.id = e.owner_user_id`;

export const shapeEnquiry = (crypto: EnquiryCrypto, inst: string, r: EnquiryRow) => ({
  id: r.id,
  ref: ref(r.id),
  campusId: r.campus_id,
  campusName: r.campus_name,
  childName: r.child_name,
  dateOfBirth: r.date_of_birth,
  gender: r.gender,
  desiredClass: r.desired_class,
  source: r.source,
  guardianName: r.guardian_name,
  guardianPhone: crypto.open(inst, r.id, r.guardian_phone),
  guardianEmail: r.guardian_email,
  stageId: r.stage_id,
  stageName: r.stage_name,
  stageKind: r.stage_kind,
  ownerUserId: r.owner_user_id,
  ownerName: r.owner_name,
  nextFollowUpOn: r.next_follow_up_on,
  overdue: r.overdue,
  proposedDecision: r.proposed_decision,
  decision: r.decision,
  studentId: r.student_id,
  merged: Boolean(r.merged_into),
  submittedVia: r.submitted_via,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const shapeDetail = (crypto: EnquiryCrypto, inst: string, r: EnquiryRow) => ({
  ...shapeEnquiry(crypto, inst, r),
  bForm: formatBForm(crypto.open(inst, r.id, r.b_form)),
  proposedReason: r.proposed_reason,
  decisionNote: r.decision_note,
  decidedAt: r.decided_at,
  enrolledAt: r.enrolled_at,
  mergedInto: r.merged_into,
});

/** A merged or enrolled enquiry is history: nothing on it changes any more. */
export function assertOpen(r: { stage_kind: string; merged_into: string | null }) {
  if (r.merged_into || r.stage_kind === 'enrolled') throw new AppError('ADMISSIONS_CLOSED');
}

/** The row, or 404. Another campus's enquiry is invisible to campus RLS, so it is simply not found. */
export async function loadEnquiry(tx: Tx, id: string, lock = false): Promise<EnquiryRow> {
  // Lock first, read second: `for update` on the joined SELECT re-checks the joins against the OLD
  // stage row once a competing request has moved the enquiry, and the waiting request then finds
  // nothing (a 404) instead of "already enrolled". A second statement takes a fresh snapshot.
  if (lock) await tx.execute(sql`select 1 from enquiries where id = ${id} for update`);
  const today = await todayFor(tx);
  const [r] = (await tx.execute<EnquiryRow>(sql`${SELECT_ENQUIRY(today)} where e.id = ${id}`)).rows;
  if (!r) throw new AppError('RESOURCE_NOT_FOUND');
  return r;
}
