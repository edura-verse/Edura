import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { membershipRoles, roles } from '../../../platform/authz/schema.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { generateTempPassword, hashPassword } from '../../identity/application/password.js';
import { credentials, sessions, users } from '../../identity/infrastructure/schema.js';
import { memberships } from '../../tenancy/infrastructure/schema.js';
import { guardianLinks, guardians, loginIdentifiers, students } from '../infrastructure/schema.js';

// ponytail: fixed cap on free teacher accounts per institution; lift it after the first approved
// quote and make it a platform setting when the quote flow lands.
export const FREE_STAFF_CAP = 25;

export interface Actor {
  institutionId: string;
  userId: string;
}

@Injectable()
export class PeopleService {
  constructor(@Inject(Db) private readonly db: Db) {}

  listStaff(a: Actor) {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      const r = await tx.execute<{
        membership_id: string;
        user_id: string;
        name: string;
        email: string | null;
        status: string;
        role: string;
      }>(sql`
        select m.id as membership_id, m.user_id, u.display_name as name, u.email, m.status, r.key as role
        from memberships m
        join users u on u.id = m.user_id
        join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        where r.key in ('owner', 'teacher')
        order by r.key = 'owner' desc, u.display_name`);
      return r.rows.map((x) => ({
        membershipId: x.membership_id,
        userId: x.user_id,
        name: x.name,
        email: x.email,
        status: x.status,
        role: x.role,
      }));
    });
  }

  listStudents(a: Actor) {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      const r = await tx.execute<{
        membership_id: string;
        user_id: string;
        name: string;
        username: string | null;
        status: string;
        guardians: { name: string; email: string | null; phone: string }[];
      }>(sql`
        select m.id as membership_id, s.user_id, u.display_name as name, li.username, m.status,
          coalesce(json_agg(json_build_object('name', gu.display_name, 'email', gu.email, 'phone', g.phone))
            filter (where g.user_id is not null), '[]') as guardians
        from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
        join users u on u.id = s.user_id
        left join login_identifiers li on li.institution_id = s.institution_id and li.user_id = s.user_id
        left join guardian_links gl on gl.institution_id = s.institution_id and gl.student_user_id = s.user_id
        left join guardians g on g.institution_id = gl.institution_id and g.user_id = gl.guardian_user_id
        left join users gu on gu.id = g.user_id
        group by m.id, s.user_id, u.display_name, li.username, m.status
        order by u.display_name`);
      return r.rows.map((x) => ({
        membershipId: x.membership_id,
        userId: x.user_id,
        name: x.name,
        username: x.username,
        status: x.status,
        guardians: x.guardians,
      }));
    });
  }

  /** The active students this person may see: themselves (student) or their linked children (guardian). */
  ownedStudents(a: Actor) {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      const r = await tx.execute<{ user_id: string; name: string }>(sql`
        select s.user_id, u.display_name as name
        from students s
        join users u on u.id = s.user_id
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
        where s.user_id = ${a.userId}
           or s.user_id in (select gl.student_user_id from guardian_links gl where gl.guardian_user_id = ${a.userId})
        order by u.display_name`);
      return r.rows.map((x) => ({ userId: x.user_id, name: x.name }));
    });
  }

  async addTeacher(a: Actor, input: { name: string; email: string }) {
    const email = input.email.trim().toLowerCase();
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      const [{ n } = { n: 0 }] = (
        await tx.execute<{ n: number }>(sql`
          select count(*)::int as n from membership_roles mr
          join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
          where r.key = 'teacher'`)
      ).rows;
      if (n >= FREE_STAFF_CAP) throw new AppError('PEOPLE_STAFF_LIMIT_REACHED');
      await this.assertEmailFree(tx, email);
      const userId = await this.createUser(tx, { name: input.name, email, passwordHash });
      const membershipId = await this.createMembership(tx, a, userId, 'teacher', 'active');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.teacher_added',
        entityType: 'membership',
        entityId: membershipId,
      });
      return { membershipId, email, tempPassword };
    });
  }

  /**
   * A student needs a guardian. The guardian is looked up by email inside this institution and
   * reused if present (siblings), otherwise created. Both start as pending_payment: they cannot
   * sign in until the quote covering the student is approved.
   */
  async addStudent(
    a: Actor,
    input: {
      name: string;
      username: string;
      guardian: { name: string; email: string; phone: string };
    },
  ) {
    const username = input.username.trim().toLowerCase();
    const guardianEmail = input.guardian.email.trim().toLowerCase();
    const studentPassword = generateTempPassword();
    const studentHash = await hashPassword(studentPassword);
    const guardianPassword = generateTempPassword();
    const guardianHash = await hashPassword(guardianPassword);
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      const [taken] = await tx
        .select({ id: loginIdentifiers.id })
        .from(loginIdentifiers)
        .where(eq(loginIdentifiers.username, username));
      if (taken) throw new AppError('PEOPLE_USERNAME_TAKEN');

      const [existing] = await tx
        .select({ userId: guardians.userId })
        .from(guardians)
        .innerJoin(users, eq(users.id, guardians.userId))
        .where(eq(users.email, guardianEmail));
      let guardianUserId = existing?.userId;
      if (!guardianUserId) {
        await this.assertEmailFree(tx, guardianEmail);
        guardianUserId = await this.createUser(tx, {
          name: input.guardian.name,
          email: guardianEmail,
          passwordHash: guardianHash,
        });
        await this.createMembership(tx, a, guardianUserId, 'guardian', 'pending_payment');
        await tx.insert(guardians).values({
          institutionId: a.institutionId,
          userId: guardianUserId,
          phone: input.guardian.phone,
        });
      }

      const studentUserId = await this.createUser(tx, {
        name: input.name,
        email: null,
        passwordHash: studentHash,
      });
      const membershipId = await this.createMembership(
        tx,
        a,
        studentUserId,
        'student',
        'pending_payment',
      );
      await tx
        .insert(loginIdentifiers)
        .values({ institutionId: a.institutionId, userId: studentUserId, username });
      await tx.insert(students).values({ institutionId: a.institutionId, userId: studentUserId });
      await tx.insert(guardianLinks).values({
        institutionId: a.institutionId,
        guardianUserId,
        studentUserId,
      });
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.student_added',
        entityType: 'membership',
        entityId: membershipId,
      });
      return {
        membershipId,
        username,
        tempPassword: studentPassword,
        guardian: {
          email: guardianEmail,
          existing: Boolean(existing),
          tempPassword: existing ? null : guardianPassword,
        },
      };
    });
  }

  /** Administrators can reset teachers, students and guardians, never owners. */
  async resetPassword(a: Actor, membershipId: string) {
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    const userId = await this.db.withTenant(
      { tenantId: a.institutionId, actorUserId: a.userId },
      async (tx) => {
        const [m] = await tx
          .select({ userId: memberships.userId, role: roles.key })
          .from(memberships)
          .innerJoin(membershipRoles, eq(membershipRoles.membershipId, memberships.id))
          .innerJoin(
            roles,
            and(
              eq(roles.id, membershipRoles.roleId),
              eq(roles.institutionId, memberships.institutionId),
            ),
          )
          .where(eq(memberships.id, membershipId));
        if (!m) throw new AppError('RESOURCE_NOT_FOUND');
        if (m.role === 'owner') throw new AppError('AUTHZ_PERMISSION_DENIED');
        return m.userId;
      },
    );
    // The account must belong to this institution only: a reset must never lock someone out of,
    // or take over, access in another institution.
    const mine = await this.db.withUser(userId, (tx) =>
      tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.userId, userId)),
    );
    if (mine.length !== 1) throw new AppError('AUTHZ_PERMISSION_DENIED');

    await this.db.global(async (tx) => {
      await tx
        .update(credentials)
        .set({ passwordHash, mustChangePassword: true, passwordChangedAt: new Date() })
        .where(eq(credentials.userId, userId));
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'password_reset' })
        .where(and(eq(sessions.userId, userId), sql`${sessions.revokedAt} is null`));
    });
    await this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, (tx) =>
      recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.password_reset',
        entityType: 'membership',
        entityId: membershipId,
      }),
    );
    return { tempPassword };
  }

  private async assertEmailFree(tx: Tx, email: string) {
    const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (u) throw new AppError('PEOPLE_EMAIL_IN_USE');
  }

  private async createUser(
    tx: Tx,
    u: { name: string; email: string | null; passwordHash: string },
  ): Promise<string> {
    const [row] = await tx
      .insert(users)
      .values({ email: u.email, displayName: u.name })
      .returning({ id: users.id });
    if (!row) throw new Error('user insert failed');
    await tx
      .insert(credentials)
      .values({ userId: row.id, passwordHash: u.passwordHash, mustChangePassword: true });
    return row.id;
  }

  private async createMembership(
    tx: Tx,
    a: Actor,
    userId: string,
    roleKey: string,
    status: 'active' | 'pending_payment',
  ): Promise<string> {
    const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, roleKey));
    if (!role) throw new Error(`system role ${roleKey} missing`);
    const [m] = await tx
      .insert(memberships)
      .values({ institutionId: a.institutionId, userId, status })
      .returning({ id: memberships.id });
    if (!m) throw new Error('membership insert failed');
    await tx
      .insert(membershipRoles)
      .values({ institutionId: a.institutionId, membershipId: m.id, roleId: role.id });
    return m.id;
  }
}
