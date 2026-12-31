import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { csv, normName, percentBps, type Score } from '../domain/rules.js';
import { ensureDesk, firstOfKind, liveStages } from './desk.js';
import {
  addActivity,
  assertEnquiryDates,
  assertOpen,
  bFormDigits,
  EnquiryCrypto,
  type EnquiryRow,
  insertEnquiry,
  loadEnquiry,
  type NewEnquiry,
  ref,
  SELECT_ENQUIRY,
  shapeDetail,
  shapeEnquiry,
} from './enquiry-core.js';

export interface ListFilter {
  view?: 'open' | 'closed' | 'all';
  stageId?: string;
  campusId?: string;
  owner?: string; // 'me' | 'none' | user id
  source?: string;
  followUp?: 'overdue' | 'today' | 'due' | 'week' | 'none';
  q?: string;
  sort?: 'created' | 'name' | 'followUp' | 'stage';
  dir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export type EnquiryPatch = Partial<
  Pick<
    NewEnquiry,
    | 'childName'
    | 'dateOfBirth'
    | 'gender'
    | 'bForm'
    | 'desiredClass'
    | 'source'
    | 'guardianName'
    | 'guardianPhone'
    | 'guardianEmail'
    | 'ownerUserId'
    | 'nextFollowUpOn'
  >
>;

const SORTS: Record<NonNullable<ListFilter['sort']>, string> = {
  created: 'e.created_at',
  name: 'lower(e.child_name)',
  followUp: 'e.next_follow_up_on',
  stage: 's.position',
};

@Injectable()
export class EnquiriesService extends TenantService {
  readonly crypto: EnquiryCrypto;
  constructor(@Inject(Db) db: Db, @Inject(SecretBox) box: SecretBox) {
    super(db);
    this.crypto = new EnquiryCrypto(box);
  }

  // ── Reads ──────────────────────────────────────────────────────────────

  private filters(a: Actor, f: ListFilter, today: string): SQL[] {
    const w: SQL[] = [sql`e.merged_into is null`];
    if (f.view === 'open') w.push(sql`s.kind = 'open'`);
    if (f.view === 'closed') w.push(sql`s.kind <> 'open'`);
    if (f.stageId) w.push(sql`e.stage_id = ${f.stageId}`);
    if (f.campusId) w.push(sql`e.campus_id = ${f.campusId}`);
    if (f.source) w.push(sql`e.source = ${f.source}`);
    if (f.owner === 'me') w.push(sql`e.owner_user_id = ${a.userId}`);
    else if (f.owner === 'none') w.push(sql`e.owner_user_id is null`);
    else if (f.owner) w.push(sql`e.owner_user_id = ${f.owner}`);
    if (f.followUp === 'overdue')
      w.push(sql`e.next_follow_up_on < ${today}::date and s.kind = 'open'`);
    if (f.followUp === 'due')
      w.push(sql`e.next_follow_up_on <= ${today}::date and s.kind = 'open'`);
    if (f.followUp === 'today')
      w.push(sql`e.next_follow_up_on = ${today}::date and s.kind = 'open'`);
    if (f.followUp === 'week')
      w.push(
        sql`e.next_follow_up_on between ${today}::date and (${today}::date + 7) and s.kind = 'open'`,
      );
    if (f.followUp === 'none') w.push(sql`e.next_follow_up_on is null and s.kind = 'open'`);
    const q = f.q?.trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const digits = q.replace(/[\s-]/g, '');
      const phoneHash = /^(\+92|0092|92|0)3\d{9}$/.test(digits)
        ? this.crypto.phoneHash(a.institutionId, `+92${digits.slice(-10)}`)
        : null;
      const bHash = /^\d{13}$/.test(digits) ? this.crypto.bFormHash(a.institutionId, digits) : null;
      w.push(sql`(e.child_name ilike ${like} or e.guardian_name ilike ${like}
        or e.id::text ilike ${like.replace(/^%ENQ-/i, '%')}
        or e.guardian_phone_hash = ${phoneHash} or e.b_form_hash = ${bHash})`);
    }
    return w;
  }

  list(a: Actor, f: ListFilter) {
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      const today = await todayFor(tx);
      const where = sql.join(this.filters(a, f, today), sql` and `);
      const page = Math.max(1, f.page ?? 1);
      const size = Math.min(100, Math.max(1, f.pageSize ?? 25));
      const col = SORTS[f.sort ?? 'created'];
      const dir = f.dir === 'asc' ? 'asc' : 'desc';
      const rows = await tx.execute<EnquiryRow>(sql`${SELECT_ENQUIRY(today)}
        where ${where}
        order by ${sql.raw(col)} ${sql.raw(dir)} nulls last, e.created_at desc
        limit ${size} offset ${(page - 1) * size}`);
      const [n] = (
        await tx.execute<{ n: number }>(sql`select count(*)::int as n from enquiries e
          join admission_stages s on s.institution_id = e.institution_id and s.id = e.stage_id where ${where}`)
      ).rows;
      return {
        rows: rows.rows.map((r) => shapeEnquiry(this.crypto, a.institutionId, r)),
        total: n?.n ?? 0,
        page,
        pageSize: size,
      };
    });
  }

  async csv(a: Actor, f: ListFilter) {
    const out = await this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      const today = await todayFor(tx);
      const where = sql.join(this.filters(a, f, today), sql` and `);
      const r = await tx.execute<EnquiryRow>(sql`${SELECT_ENQUIRY(today)}
        where ${where} order by e.created_at desc limit 5000`);
      await this.audit(tx, a, 'admissions.exported', 'enquiry', undefined, { rows: r.rows.length });
      return r.rows;
    });
    return csv([
      [
        'Reference',
        'Child',
        'Date of birth',
        'Gender',
        'Desired class',
        'Campus',
        'Source',
        'Guardian',
        'Guardian phone',
        'Guardian email',
        'Stage',
        'Owner',
        'Next follow-up',
        'Created',
      ],
      ...out.map((r) => {
        const e = shapeEnquiry(this.crypto, a.institutionId, r);
        return [
          e.ref,
          e.childName,
          e.dateOfBirth,
          e.gender,
          e.desiredClass,
          e.campusName,
          e.source,
          e.guardianName,
          e.guardianPhone,
          e.guardianEmail,
          e.stageName,
          e.ownerName,
          e.nextFollowUpOn,
          e.createdAt.slice(0, 10),
        ];
      }),
    ]);
  }

  row(tx: Tx, id: string, lock = false): Promise<EnquiryRow> {
    return loadEnquiry(tx, id, lock);
  }

  /** The campus an enquiry belongs to (so a caller can narrow to it before a write). */
  campusOf(a: Actor, id: string) {
    return this.tenant(a, async (tx) => (await this.row(tx, id)).campus_id);
  }

  private async duplicatesOf(tx: Tx, r: EnquiryRow) {
    const rows = (
      await tx.execute<{
        id: string;
        child_name: string;
        guardian_name: string;
        campus_name: string;
        stage_name: string;
        created_at: string;
        reason: string;
      }>(sql`
      select e.id, e.child_name, e.guardian_name, c.name as campus_name, s.name as stage_name, e.created_at::text,
        case when e.b_form_hash is not null and e.b_form_hash = ${r.b_form_hash} then 'b_form' else 'phone_name_dob' end as reason
      from enquiries e
      join admission_stages s on s.institution_id = e.institution_id and s.id = e.stage_id
      join campuses c on c.institution_id = e.institution_id and c.id = e.campus_id
      where e.merged_into is null and e.id <> ${r.id}
        and ((e.b_form_hash is not null and e.b_form_hash = ${r.b_form_hash})
          or (e.guardian_phone_hash = ${r.guardian_phone_hash}
              and lower(regexp_replace(trim(e.child_name), '\\s+', ' ', 'g')) = ${normName(r.child_name)}
              and e.date_of_birth is not distinct from ${r.date_of_birth}::date))
      order by e.created_at`)
    ).rows;
    return rows.map((d) => ({
      id: d.id,
      ref: ref(d.id),
      childName: d.child_name,
      guardianName: d.guardian_name,
      campusName: d.campus_name,
      stageName: d.stage_name,
      createdAt: d.created_at,
      reason: d.reason as 'b_form' | 'phone_name_dob',
    }));
  }

  detail(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await this.row(tx, id);
      const stages = await liveStages(tx);
      const activities = (
        await tx.execute<{
          id: string;
          kind: string;
          body: string | null;
          from_stage: string | null;
          to_stage: string | null;
          meta: Record<string, unknown>;
          actor: string | null;
          created_at: string;
        }>(sql`
        select x.id, x.kind, x.body, fs.name as from_stage, ts.name as to_stage, x.meta, u.display_name as actor, x.created_at::text
        from enquiry_activities x
        left join admission_stages fs on fs.institution_id = x.institution_id and fs.id = x.from_stage_id
        left join admission_stages ts on ts.institution_id = x.institution_id and ts.id = x.to_stage_id
        left join users u on u.id = x.actor_user_id
        where x.enquiry_id = ${id} order by x.created_at desc, x.id desc`)
      ).rows.map((x) => ({
        id: x.id,
        kind: x.kind,
        body: x.body,
        fromStage: x.from_stage,
        toStage: x.to_stage,
        meta: x.meta,
        actor: x.actor,
        createdAt: x.created_at,
      }));
      const documents = (
        await tx.execute<{
          id: string;
          doc_type: string;
          kind: string;
          content_type: string;
          size_bytes: number;
          original_name: string;
          uploader: string | null;
          created_at: string;
        }>(sql`select d.id, d.doc_type, d.kind, d.content_type, d.size_bytes, d.original_name, u.display_name as uploader, d.created_at::text
          from enquiry_documents d left join users u on u.id = d.uploaded_by
          where d.enquiry_id = ${id} order by d.created_at`)
      ).rows.map((d) => ({
        id: d.id,
        docType: d.doc_type,
        kind: d.kind,
        contentType: d.content_type,
        sizeBytes: d.size_bytes,
        name: d.original_name,
        uploadedBy: d.uploader,
        createdAt: d.created_at,
      }));
      const assessments = (
        await tx.execute<{
          id: string;
          held_on: string;
          assessor: string | null;
          scores: Score[];
          result: string;
          notes: string | null;
        }>(sql`select a.id, a.held_on::text, u.display_name as assessor, a.scores, a.result, a.notes
          from admission_assessments a left join users u on u.id = a.assessor_user_id
          where a.enquiry_id = ${id} order by a.held_on, a.created_at`)
      ).rows.map((x) => ({
        id: x.id,
        heldOn: x.held_on,
        assessor: x.assessor,
        scores: x.scores,
        percentBps: percentBps(x.scores),
        result: x.result,
        notes: x.notes,
      }));
      const mergedFrom = (
        await tx.execute<{ id: string; child_name: string }>(
          sql`select id, child_name from enquiries where merged_into = ${id} order by merged_at`,
        )
      ).rows.map((m) => ({ id: m.id, ref: ref(m.id), childName: m.child_name }));
      const student = r.student_id
        ? (
            await tx.execute<{ name: string }>(
              sql`select display_name as name from users where id = ${r.student_id}`,
            )
          ).rows[0]
        : undefined;
      return {
        ...shapeDetail(this.crypto, a.institutionId, r),
        stages,
        activities,
        documents,
        assessments,
        mergedFrom,
        duplicates: r.merged_into ? [] : await this.duplicatesOf(tx, r),
        studentName: student?.name ?? null,
      };
    });
  }

  /** Officers who can own an enquiry: members whose role grants admissions:manage in this scope. */
  private async officersIn(tx: Tx) {
    const r = await tx.execute<{ user_id: string; name: string }>(sql`
      select distinct u.id as user_id, u.display_name as name
      from memberships m
      join users u on u.id = m.user_id
      join membership_roles mr on mr.membership_id = m.id
      join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
      where m.status = 'active' and rp.permission_key = 'admissions:manage'
        and (mr.campus_id is null or current_setting('app.org_level', true) = 'on'
             or mr.campus_id = nullif(current_setting('app.campus_id', true), '')::uuid)
      order by u.display_name`);
    return r.rows.map((x) => ({ userId: x.user_id, name: x.name }));
  }

  officers(a: Actor) {
    return this.tenant(a, (tx) => this.officersIn(tx));
  }

  private async assertOwner(tx: Tx, ownerUserId: string | null | undefined) {
    if (!ownerUserId) return;
    if (!(await this.officersIn(tx)).some((o) => o.userId === ownerUserId))
      throw new AppError('VALIDATION_FAILED', [
        { path: 'ownerUserId', message: 'choose a member of the admission team' },
      ]);
  }

  private async assertSource(tx: Tx, source: string) {
    const [s] = (
      await tx.execute<{ sources: string[] }>(sql`select sources from admission_settings`)
    ).rows;
    if (!s?.sources.includes(source))
      throw new AppError('VALIDATION_FAILED', [{ path: 'source', message: 'unknown source' }]);
  }

  // ── Writes ─────────────────────────────────────────────────────────────

  create(a: Actor, input: NewEnquiry) {
    if (!('campusId' in a.campus)) throw new AppError('CAMPUS_NOT_SELECTED');
    const campusId = a.campus.campusId;
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      await this.assertSource(tx, input.source);
      await this.assertOwner(tx, input.ownerUserId);
      const landing = await firstOfKind(tx, 'open');
      const made = await insertEnquiry(
        tx,
        this.crypto,
        { institutionId: a.institutionId, campusId, stageId: landing.id },
        { userId: a.userId, via: 'staff' },
        { ...input, ownerUserId: input.ownerUserId ?? a.userId },
      );
      if (made.replay) return { id: made.id, ref: ref(made.id), duplicates: 0, replay: true };
      await this.audit(tx, a, 'admissions.enquiry_created', 'enquiry', made.id, {
        childName: input.childName,
        source: input.source,
      });
      const r = await this.row(tx, made.id);
      return {
        id: made.id,
        ref: ref(made.id),
        duplicates: (await this.duplicatesOf(tx, r)).length,
        replay: false,
      };
    });
  }

  update(a: Actor, id: string, p: EnquiryPatch) {
    return this.tenant(a, async (tx) => {
      const r = await this.row(tx, id, true);
      assertOpen(r);
      const inst = a.institutionId;
      const sets: SQL[] = [];
      const changed: string[] = [];
      const set = (col: string, v: unknown, key: string) => {
        sets.push(sql`${sql.raw(col)} = ${v}`);
        changed.push(key);
      };
      await assertEnquiryDates(tx, {
        dateOfBirth: p.dateOfBirth === r.date_of_birth ? null : p.dateOfBirth,
        nextFollowUpOn: p.nextFollowUpOn === r.next_follow_up_on ? null : p.nextFollowUpOn,
      });
      if (p.childName !== undefined && p.childName !== r.child_name)
        set('child_name', p.childName, 'childName');
      if (p.dateOfBirth !== undefined && (p.dateOfBirth ?? null) !== r.date_of_birth)
        set('date_of_birth', p.dateOfBirth ?? null, 'dateOfBirth');
      if (p.gender !== undefined && (p.gender ?? null) !== r.gender)
        set('gender', p.gender ?? null, 'gender');
      if (p.desiredClass !== undefined && (p.desiredClass ?? null) !== r.desired_class)
        set('desired_class', p.desiredClass ?? null, 'desiredClass');
      if (p.source !== undefined && p.source !== r.source) {
        await this.assertSource(tx, p.source);
        set('source', p.source, 'source');
      }
      if (p.guardianName !== undefined && p.guardianName !== r.guardian_name)
        set('guardian_name', p.guardianName, 'guardianName');
      if (
        p.guardianEmail !== undefined &&
        (p.guardianEmail?.toLowerCase() ?? null) !== r.guardian_email
      )
        set('guardian_email', p.guardianEmail?.toLowerCase() ?? null, 'guardianEmail');
      if (p.guardianPhone !== undefined) {
        const was = this.crypto.open(inst, id, r.guardian_phone);
        if (p.guardianPhone !== was) {
          set('guardian_phone', this.crypto.seal(inst, id, p.guardianPhone), 'guardianPhone');
          set('guardian_phone_hash', this.crypto.phoneHash(inst, p.guardianPhone), 'guardianPhone');
        }
      }
      if (p.bForm !== undefined) {
        const digits = bFormDigits(p.bForm);
        const was = this.crypto.open(inst, id, r.b_form);
        if ((digits ?? null) !== (was ?? null)) {
          set('b_form', this.crypto.seal(inst, id, digits), 'bForm');
          set('b_form_hash', digits ? this.crypto.bFormHash(inst, digits) : null, 'bForm');
        }
      }
      if (p.ownerUserId !== undefined && (p.ownerUserId ?? null) !== r.owner_user_id) {
        await this.assertOwner(tx, p.ownerUserId);
        set('owner_user_id', p.ownerUserId ?? null, 'ownerUserId');
      }
      if (p.nextFollowUpOn !== undefined && (p.nextFollowUpOn ?? null) !== r.next_follow_up_on) {
        set('next_follow_up_on', p.nextFollowUpOn ?? null, 'nextFollowUpOn');
        await addActivity(tx, { institutionId: inst, campusId: r.campus_id }, id, a.userId, {
          kind: 'follow_up',
          body: p.nextFollowUpOn ? `Follow-up set for ${p.nextFollowUpOn}` : 'Follow-up cleared',
        });
      }
      if (!sets.length) return;
      await tx.execute(
        sql`update enquiries set ${sql.join(sets, sql`, `)}, updated_at = now() where id = ${id}`,
      );
      await this.audit(tx, a, 'admissions.enquiry_updated', 'enquiry', id, { fields: changed });
    });
  }

  /**
   * Moves between open stages, or to a withdrawn stage. Decisions and enrolment have their own
   * endpoints. Moving a decided enquiry back to an open stage cancels the decision, so the caller
   * has to say so (`reopen`), and the timeline records it.
   */
  moveStage(a: Actor, id: string, stageId: string, note?: string | null, reopen = false) {
    return this.tenant(a, async (tx) => {
      const r = await this.row(tx, id, true);
      assertOpen(r);
      if (r.proposed_decision) throw new AppError('ADMISSIONS_DECISION_PENDING');
      const to = (await liveStages(tx)).find((s) => s.id === stageId);
      if (!to) throw new AppError('RESOURCE_NOT_FOUND');
      if (to.kind === 'approved' || to.kind === 'rejected')
        throw new AppError('VALIDATION_FAILED', [
          { path: 'stageId', message: 'approve or reject the enquiry with a decision' },
        ]);
      if (to.kind === 'enrolled')
        throw new AppError('VALIDATION_FAILED', [
          { path: 'stageId', message: 'use Enrol to create the student' },
        ]);
      if (to.id === r.stage_id) return;
      const cancels = to.kind === 'open' ? r.decision : null;
      if (cancels && !reopen) throw new AppError('ADMISSIONS_REOPEN_REQUIRED');
      // Out of a decision: a reopened enquiry has no decision any more.
      await tx.execute(sql`update enquiries set stage_id = ${to.id}, updated_at = now(),
        decision = case when ${to.kind === 'open'} then null else decision end,
        decision_note = case when ${to.kind === 'open'} then null else decision_note end,
        decided_by = case when ${to.kind === 'open'} then null else decided_by end,
        decided_at = case when ${to.kind === 'open'} then null else decided_at end
        where id = ${id}`);
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: r.campus_id },
        id,
        a.userId,
        {
          kind: 'stage_change',
          body: cancels ? null : (note ?? null),
          fromStageId: r.stage_id,
          toStageId: to.id,
        },
      );
      await this.audit(tx, a, 'admissions.stage_changed', 'enquiry', id, {
        from: r.stage_name,
        to: to.name,
      });
      if (cancels) {
        const what = cancels === 'approved' ? 'Approval' : 'Refusal';
        await addActivity(
          tx,
          { institutionId: a.institutionId, campusId: r.campus_id },
          id,
          a.userId,
          {
            kind: 'decision',
            body: `${what} cancelled${note ? `: ${note}` : ''}`,
          },
        );
        await this.audit(tx, a, 'admissions.decision_cancelled', 'enquiry', id, {
          decision: cancels,
        });
      }
    });
  }

  /** A note, call, visit or WhatsApp message in the timeline; may also set the next follow-up. */
  logActivity(
    a: Actor,
    id: string,
    input: {
      kind: 'note' | 'call' | 'visit' | 'whatsapp';
      body: string;
      nextFollowUpOn?: string | null;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await this.row(tx, id, true);
      assertOpen(r);
      await assertEnquiryDates(tx, {
        nextFollowUpOn: input.nextFollowUpOn === r.next_follow_up_on ? null : input.nextFollowUpOn,
      });
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: r.campus_id },
        id,
        a.userId,
        {
          kind: input.kind,
          body: input.body,
        },
      );
      if (input.nextFollowUpOn !== undefined) {
        await tx.execute(
          sql`update enquiries set next_follow_up_on = ${input.nextFollowUpOn}, updated_at = now() where id = ${id}`,
        );
        if (input.nextFollowUpOn)
          await addActivity(
            tx,
            { institutionId: a.institutionId, campusId: r.campus_id },
            id,
            a.userId,
            {
              kind: 'follow_up',
              body: `Follow-up set for ${input.nextFollowUpOn}`,
            },
          );
      } else await tx.execute(sql`update enquiries set updated_at = now() where id = ${id}`);
      await this.audit(tx, a, 'admissions.activity_logged', 'enquiry', id, { kind: input.kind });
    });
  }

  /** Folds `sourceId` into `intoId`: blanks are filled, documents and assessments move, the source is hidden. */
  merge(a: Actor, sourceId: string, intoId: string) {
    if (sourceId === intoId)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'intoId', message: 'choose another enquiry' },
      ]);
    return this.tenant(a, async (tx) => {
      // Lock in id order so two merges the other way round cannot deadlock.
      const [first, second] = [sourceId, intoId].sort();
      await this.row(tx, first as string, true);
      await this.row(tx, second as string, true);
      const src = await this.row(tx, sourceId);
      const dst = await this.row(tx, intoId);
      assertOpen(src);
      assertOpen(dst);
      if (src.proposed_decision || dst.proposed_decision)
        throw new AppError('ADMISSIONS_DECISION_PENDING');
      const inst = a.institutionId;
      const dstB = this.crypto.open(inst, dst.id, dst.b_form);
      const srcB = this.crypto.open(inst, src.id, src.b_form);
      const fill: SQL[] = [];
      if (!dst.date_of_birth && src.date_of_birth)
        fill.push(sql`date_of_birth = ${src.date_of_birth}`);
      if (!dst.gender && src.gender) fill.push(sql`gender = ${src.gender}`);
      if (!dst.desired_class && src.desired_class)
        fill.push(sql`desired_class = ${src.desired_class}`);
      if (!dst.guardian_email && src.guardian_email)
        fill.push(sql`guardian_email = ${src.guardian_email}`);
      if (!dst.owner_user_id && src.owner_user_id)
        fill.push(sql`owner_user_id = ${src.owner_user_id}`);
      if (!dstB && srcB)
        fill.push(
          sql`b_form = ${this.crypto.seal(inst, dst.id, srcB)}`,
          sql`b_form_hash = ${this.crypto.bFormHash(inst, srcB)}`,
        );
      if (fill.length)
        await tx.execute(
          sql`update enquiries set ${sql.join(fill, sql`, `)}, updated_at = now() where id = ${dst.id}`,
        );
      await tx.execute(
        sql`update enquiry_documents set enquiry_id = ${dst.id}, campus_id = ${dst.campus_id} where enquiry_id = ${src.id}`,
      );
      await tx.execute(
        sql`update admission_assessments set enquiry_id = ${dst.id}, campus_id = ${dst.campus_id} where enquiry_id = ${src.id}`,
      );
      await tx.execute(
        sql`update enquiries set merged_into = ${dst.id}, merged_at = now(), next_follow_up_on = null, updated_at = now() where id = ${src.id}`,
      );
      await addActivity(tx, { institutionId: inst, campusId: dst.campus_id }, dst.id, a.userId, {
        kind: 'merge',
        body: `Merged ${ref(src.id)} (${src.child_name}) into this enquiry`,
        meta: { from: src.id },
      });
      await addActivity(tx, { institutionId: inst, campusId: src.campus_id }, src.id, a.userId, {
        kind: 'merge',
        body: `Merged into ${ref(dst.id)} (${dst.child_name})`,
        meta: { into: dst.id },
      });
      await this.audit(tx, a, 'admissions.enquiry_merged', 'enquiry', src.id, { into: dst.id });
    });
  }
}
