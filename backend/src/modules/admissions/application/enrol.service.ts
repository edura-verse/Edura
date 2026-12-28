import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { type NewStudent, PeopleService } from '../../people/application/people.service.js';
import { firstOfKind } from './desk.js';
import { addActivity, loadEnquiry, ref } from './enquiry-core.js';

/**
 * "Enrol": the existing insertStudent does the work (it reuses a guardian by email and makes the
 * student pending_payment, as the Add student page does); this wraps it so the enquiry is linked
 * and closed in the SAME transaction. One enquiry can never produce a second student: the row is
 * locked, `enquiries.student_id` is unique, and a repeat with the same key is answered from the
 * first result.
 */
@Injectable()
export class AdmissionEnrolService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(PeopleService) private readonly people: PeopleService,
  ) {
    super(db);
  }

  /** The caller is narrowed to the enquiry's campus (controller: actorIn(auth, campusOf(id))). */
  async enrol(a: Actor, id: string, input: { idempotencyKey: string; student: NewStudent }) {
    if (!('campusId' in a.campus)) throw new AppError('CAMPUS_NOT_SELECTED');
    // Password hashing is slow: done before the transaction, as the Add student page does.
    const secrets = await this.people.studentSecrets();
    return this.tenant(a, async (tx) => {
      const e = await loadEnquiry(tx, id, true);
      if (e.student_id) {
        const [k] = (
          await tx.execute<{ enrol_key: string | null }>(
            sql`select enrol_key from enquiries where id = ${id}`,
          )
        ).rows;
        if (k?.enrol_key === input.idempotencyKey)
          return { replay: true as const, studentUserId: e.student_id, ref: ref(id) };
        throw new AppError('ADMISSIONS_ALREADY_ENROLLED');
      }
      if (e.merged_into) throw new AppError('ADMISSIONS_CLOSED');
      // The one way back in: the student was deleted (never paid), so the enquiry may enrol again.
      if (e.stage_kind !== 'approved' && e.stage_kind !== 'enrolled')
        throw new AppError('ADMISSIONS_NOT_APPROVED');
      if (e.proposed_decision) throw new AppError('ADMISSIONS_DECISION_PENDING');

      const made = await this.people.insertStudent(tx, a, input.student, secrets);
      if (e.gender || e.date_of_birth)
        await tx.execute(
          sql`update students set gender = coalesce(${e.gender}, gender), date_of_birth = coalesce(${e.date_of_birth}::date, date_of_birth)
              where user_id = ${made.userId}`,
        );
      const to = await firstOfKind(tx, 'enrolled');
      await tx.execute(sql`update enquiries set student_id = ${made.userId}, enrol_key = ${input.idempotencyKey},
        stage_id = ${to.id}, enrolled_at = now(), updated_at = now() where id = ${id}`);
      await addActivity(
        tx,
        { institutionId: a.institutionId, campusId: e.campus_id },
        id,
        a.userId,
        {
          kind: 'enrolled',
          body: `Enrolled as ${input.student.name} (${made.username})`,
          fromStageId: e.stage_id,
          toStageId: to.id,
          meta: { studentUserId: made.userId },
        },
      );
      await this.audit(tx, a, 'admissions.enquiry_enrolled', 'enquiry', id, {
        studentUserId: made.userId,
        guardianReused: made.guardian.existing,
      });
      return {
        replay: false as const,
        studentUserId: made.userId,
        ref: ref(id),
        username: made.username,
        tempPassword: made.tempPassword,
        guardian: made.guardian,
        free: made.free,
      };
    });
  }
}
