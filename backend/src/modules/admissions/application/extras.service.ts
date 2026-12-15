import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { FILE_STORE, type FileStore } from '../../../platform/storage/storage.js';
import { LIMITS, sniff } from '../../files/application/files.service.js';
import { type Score } from '../domain/rules.js';
import { addActivity, assertOpen, loadEnquiry } from './enquiry-core.js';

export interface AssessmentInput {
  heldOn: string;
  assessorUserId?: string | null;
  scores: Score[];
  result: 'pending' | 'pass' | 'fail' | 'waitlist';
  notes?: string | null;
}

const MAX_DOCS = 12;
const RESULT_LABEL = {
  pending: 'pending',
  pass: 'passed',
  fail: 'did not pass',
  waitlist: 'waitlisted',
};

/** Entrance tests and the documents a family hands in. */
@Injectable()
export class AdmissionExtrasService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {
    super(db);
  }

  // ── Assessments ────────────────────────────────────────────────────────

  addAssessment(a: Actor, enquiryId: string, input: AssessmentInput) {
    return this.tenant(a, async (tx) => {
      const e = await loadEnquiry(tx, enquiryId, true);
      assertOpen(e);
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into admission_assessments (institution_id, campus_id, enquiry_id, held_on, assessor_user_id, scores, result, notes, created_by)
          values (${a.institutionId}, ${e.campus_id}, ${enquiryId}, ${input.heldOn}, ${input.assessorUserId ?? null},
            ${JSON.stringify(input.scores)}::jsonb, ${input.result}, ${input.notes ?? null}, ${a.userId})
          returning id`)
      ).rows;
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: e.campus_id },
        enquiryId,
        a.userId,
        {
          kind: 'assessment',
          body: `Assessment on ${input.heldOn}: ${RESULT_LABEL[input.result]}`,
        },
      );
      await this.audit(tx, a, 'admissions.assessment_saved', 'enquiry', enquiryId, {
        result: input.result,
      });
      return { id: row?.id as string };
    });
  }

  updateAssessment(a: Actor, id: string, input: AssessmentInput) {
    return this.tenant(a, async (tx) => {
      const [cur] = (
        await tx.execute<{ enquiry_id: string }>(
          sql`select enquiry_id from admission_assessments where id = ${id}`,
        )
      ).rows;
      if (!cur) throw new AppError('RESOURCE_NOT_FOUND');
      const e = await loadEnquiry(tx, cur.enquiry_id, true);
      assertOpen(e);
      await tx.execute(sql`update admission_assessments set held_on = ${input.heldOn},
        assessor_user_id = ${input.assessorUserId ?? null}, scores = ${JSON.stringify(input.scores)}::jsonb,
        result = ${input.result}, notes = ${input.notes ?? null}, updated_at = now() where id = ${id}`);
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: e.campus_id },
        e.id,
        a.userId,
        {
          kind: 'assessment',
          body: `Assessment on ${input.heldOn} updated: ${RESULT_LABEL[input.result]}`,
        },
      );
      await this.audit(tx, a, 'admissions.assessment_saved', 'enquiry', e.id, {
        result: input.result,
      });
    });
  }

  removeAssessment(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [cur] = (
        await tx.execute<{ enquiry_id: string }>(
          sql`select enquiry_id from admission_assessments where id = ${id}`,
        )
      ).rows;
      if (!cur) throw new AppError('RESOURCE_NOT_FOUND');
      const e = await loadEnquiry(tx, cur.enquiry_id, true);
      assertOpen(e);
      await tx.execute(sql`delete from admission_assessments where id = ${id}`);
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: e.campus_id },
        e.id,
        a.userId,
        {
          kind: 'assessment',
          body: 'An assessment was removed',
        },
      );
      await this.audit(tx, a, 'admissions.assessment_removed', 'enquiry', e.id);
    });
  }

  // ── Documents ──────────────────────────────────────────────────────────

  async uploadDocument(a: Actor, enquiryId: string, docType: string, name: string, body: Buffer) {
    if (!this.store) throw new AppError('STORAGE_NOT_CONFIGURED');
    const type = sniff(body);
    // Scans and photos only: audio and everything not recognised is refused.
    if (!type || type.kind === 'audio') throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    if (body.length > LIMITS[type.kind]) throw new AppError('PAYLOAD_TOO_LARGE');
    const store = this.store;
    const key = `${a.institutionId}/${randomUUID()}`;
    return this.tenant(a, async (tx) => {
      const e = await loadEnquiry(tx, enquiryId, true);
      assertOpen(e);
      const [n] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from enquiry_documents where enquiry_id = ${enquiryId}`,
        )
      ).rows;
      if ((n?.n ?? 0) >= MAX_DOCS)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'file', message: `at most ${MAX_DOCS} documents per enquiry` },
        ]);
      await store.put(key, body, type.contentType);
      try {
        const [row] = (
          await tx.execute<{ id: string }>(sql`
            insert into enquiry_documents (institution_id, campus_id, enquiry_id, doc_type, kind, content_type, size_bytes, original_name, storage_key, uploaded_by)
            values (${a.institutionId}, ${e.campus_id}, ${enquiryId}, ${docType}, ${type.kind}, ${type.contentType},
              ${body.length}, ${name.slice(0, 200) || 'document'}, ${key}, ${a.userId})
            returning id`)
        ).rows;
        await addActivity(
          tx,
          { institutionId: a.institutionId, campusId: e.campus_id },
          enquiryId,
          a.userId,
          {
            kind: 'document',
            body: `Added ${docType.replace(/_/g, ' ')}: ${name.slice(0, 80)}`,
          },
        );
        await this.audit(tx, a, 'admissions.document_added', 'enquiry', enquiryId, { docType });
        return { id: row?.id as string };
      } catch (err) {
        await store.delete(key); // the row did not commit: do not leave the bytes behind
        throw err;
      }
    });
  }

  async readDocument(a: Actor, id: string) {
    if (!this.store) throw new AppError('STORAGE_NOT_CONFIGURED');
    const meta = await this.tenant(a, async (tx) => {
      const [d] = (
        await tx.execute<{
          storage_key: string;
          content_type: string;
          original_name: string;
          enquiry_id: string;
        }>(
          sql`select storage_key, content_type, original_name, enquiry_id from enquiry_documents where id = ${id}`,
        )
      ).rows;
      if (!d) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'admissions.document_viewed', 'enquiry', d.enquiry_id, {
        document: id,
      });
      return d;
    });
    const body = await this.store.get(meta.storage_key);
    if (!body) throw new AppError('RESOURCE_NOT_FOUND');
    return { body, contentType: meta.content_type, name: meta.original_name };
  }

  async removeDocument(a: Actor, id: string) {
    const gone = await this.tenant(a, async (tx) => {
      const [d] = (
        await tx.execute<{ storage_key: string; enquiry_id: string }>(
          sql`select storage_key, enquiry_id from enquiry_documents where id = ${id}`,
        )
      ).rows;
      if (!d) throw new AppError('RESOURCE_NOT_FOUND');
      const e = await loadEnquiry(tx, d.enquiry_id, true);
      assertOpen(e);
      await tx.execute(sql`delete from enquiry_documents where id = ${id}`);
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: e.campus_id },
        e.id,
        a.userId,
        {
          kind: 'document',
          body: 'A document was removed',
        },
      );
      await this.audit(tx, a, 'admissions.document_removed', 'enquiry', e.id);
      return d.storage_key;
    });
    await this.store?.delete(gone);
  }
}
