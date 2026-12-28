import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { memberships } from '../../tenancy/infrastructure/schema.js';
import { guardians, staffProfiles, students } from '../infrastructure/schema.js';

/**
 * The phone number on a person's records. A number they confirm at first sign-in is put on their
 * student, parent and staff record at every institute they belong to, sealed like every number the
 * office types. The email they add stays on the account (it is never a sign-in email: a family
 * shares one) and the records show it from there.
 */
@Injectable()
export class ContactRecordsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
  ) {}

  /** The number the office put on this person's record at this institute, if any. */
  async recordPhone(userId: string, institutionId: string): Promise<string | null> {
    const sealed = await this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      async (tx) => {
        const found = await tx.execute<{ phone: string }>(sql`
          select phone from (
            select phone from students where user_id = ${userId}
            union all select phone from guardians where user_id = ${userId}
            union all select phone from staff_profiles where user_id = ${userId}
          ) r where phone is not null and phone <> '' limit 1`);
        return found.rows[0]?.phone ?? null;
      },
    );
    return this.box.openPii(sealed, institutionId, userId);
  }

  /** The Super Admin's correction: this number on the person's records at this institute. */
  async setRecordPhone(userId: string, institutionId: string, phone: string): Promise<void> {
    const sealed = this.box.sealPii(`+${phone}`, institutionId, userId);
    await this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      async (tx) => {
        await tx.update(students).set({ phone: sealed }).where(eq(students.userId, userId));
        await tx.update(guardians).set({ phone: sealed }).where(eq(guardians.userId, userId));
        await tx
          .update(staffProfiles)
          .set({ phone: sealed })
          .where(eq(staffProfiles.userId, userId));
      },
    );
  }

  /** `checked`: a code reached this number. An unchecked one never replaces the office's number. */
  async savePhone(userId: string, phone: string, checked: boolean): Promise<void> {
    const mine = await this.db.withUser(userId, (tx) =>
      tx
        .select({ institutionId: memberships.institutionId })
        .from(memberships)
        .where(eq(memberships.userId, userId)),
    );
    for (const { institutionId } of mine) {
      const sealed = this.box.sealPii(`+${phone}`, institutionId, userId);
      await this.db.withTenant(
        { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
        async (tx) => {
          await tx
            .update(students)
            .set({ phone: sealed })
            .where(and(eq(students.userId, userId), checked ? undefined : isNull(students.phone)));
          await tx
            .update(guardians)
            .set({ phone: sealed })
            .where(
              and(eq(guardians.userId, userId), checked ? undefined : isNull(guardians.phone)),
            );
          await tx
            .update(staffProfiles)
            .set({ phone: sealed })
            .where(
              and(
                eq(staffProfiles.userId, userId),
                checked ? undefined : isNull(staffProfiles.phone),
              ),
            );
        },
      );
    }
  }
}
