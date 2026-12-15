import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { familyStatus } from '../domain/rules.js';
import type { StageKind } from '../infrastructure/schema.js';
import { ref } from './enquiry-core.js';

/** What a guardian sees about their child's application: plain status, never staff notes or stages. */
@Injectable()
export class AdmissionFamilyService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /**
   * Enquiries made with the guardian's own sign-in email, and the enquiries of their linked
   * children. (An email typed into a form is not verified, so this only ever shows a status.)
   */
  mine(tenantId: string, userId: string) {
    return this.db.withTenant(
      { tenantId, actorUserId: userId, campus: ALL_CAMPUSES },
      async (tx) => {
        const r = await tx.execute<{
          id: string;
          child_name: string;
          desired_class: string | null;
          campus_name: string;
          kind: StageKind;
          has_assessment: boolean;
          next_assessment: string | null;
          updated_at: string;
          created_at: string;
        }>(sql`
        select e.id, e.child_name, e.desired_class, c.name as campus_name, s.kind,
          exists (select 1 from admission_assessments x where x.enquiry_id = e.id) as has_assessment,
          (select min(x.held_on)::text from admission_assessments x
             where x.enquiry_id = e.id and x.result = 'pending' and x.held_on >= current_date) as next_assessment,
          e.updated_at::text, e.created_at::text
        from enquiries e
        join admission_stages s on s.institution_id = e.institution_id and s.id = e.stage_id
        join campuses c on c.institution_id = e.institution_id and c.id = e.campus_id
        where e.merged_into is null
          and (e.guardian_email = (select lower(email) from users where id = ${userId})
               or e.student_id in (select student_user_id from guardian_links where guardian_user_id = ${userId}))
        order by e.created_at desc limit 50`);
        return r.rows.map((x) => ({
          ref: ref(x.id),
          childName: x.child_name,
          desiredClass: x.desired_class,
          campusName: x.campus_name,
          status: familyStatus(x.kind, x.has_assessment),
          assessmentOn: x.next_assessment,
          updatedAt: x.updated_at,
          createdAt: x.created_at,
        }));
      },
    );
  }
}
