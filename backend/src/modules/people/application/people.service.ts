import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { ROLE_TEMPLATES } from '../../../platform/authz/permissions.js';
import { membershipRoles, rolePermissions, roles } from '../../../platform/authz/schema.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { generateTempPassword, hashPassword } from '../../identity/application/password.js';
import { credentials, sessions, users } from '../../identity/infrastructure/schema.js';
import { memberships } from '../../tenancy/infrastructure/schema.js';
import {
  guardianLinks,
  guardians,
  loginIdentifiers,
  staffProfiles,
  students,
} from '../infrastructure/schema.js';

// ponytail: fixed cap on free teacher accounts per institution; lift it after the first approved
// quote and make it a platform setting when the quote flow lands.
export const FREE_STAFF_CAP = 25;

export type { Actor } from '../../../platform/authz/actor.js';

import type { Actor } from '../../../platform/authz/actor.js';

@Injectable()
export class PeopleService {
  constructor(@Inject(Db) private readonly db: Db) {}

  listStaff(a: Actor, opts: { archived?: boolean } = {}) {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      const r = await tx.execute<{
        membership_id: string;
        user_id: string;
        name: string;
        email: string | null;
        status: string;
        role: string;
        employee_id: string | null;
        designation: string | null;
        department: string | null;
        phone: string | null;
        qualifications: string | null;
        joined_on: string | null;
        archived_at: string | null;
      }>(sql`
        select m.id as membership_id, m.user_id, u.display_name as name, u.email, m.status, r.key as role,
          p.employee_id, p.designation, p.department, p.phone, p.qualifications, p.joined_on::text, p.archived_at::text
        from memberships m
        join users u on u.id = m.user_id
        join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        left join staff_profiles p on p.institution_id = m.institution_id and p.user_id = m.user_id
        where r.key not in ('student', 'guardian') and ((p.archived_at is not null) = ${Boolean(opts.archived)})
        order by r.key = 'owner' desc, u.display_name`);
      return r.rows.map((x) => ({
        membershipId: x.membership_id,
        userId: x.user_id,
        name: x.name,
        email: x.email,
        status: x.status,
        role: x.role,
        employeeId: x.employee_id,
        designation: x.designation,
        department: x.department,
        phone: x.phone,
        qualifications: x.qualifications,
        joinedOn: x.joined_on,
        archivedAt: x.archived_at,
      }));
    });
  }

  /** Employment details (admin-edited; the account itself is created by addTeacher/addStaff). */
  updateStaffProfile(
    a: Actor,
    userId: string,
    input: Partial<Omit<typeof staffProfiles.$inferInsert, 'institutionId' | 'userId'>>,
  ) {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      await tx
        .insert(staffProfiles)
        .values({ institutionId: a.institutionId, userId, ...input })
        .onConflictDoUpdate({
          target: [staffProfiles.institutionId, staffProfiles.userId],
          set: input,
        });
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.staff_profile_updated',
        entityType: 'user',
        entityId: userId,
      });
    });
  }

  /** Student details beyond the account: admission number, birth date, contacts. */
  updateStudentProfile(
    a: Actor,
    userId: string,
    input: Partial<Omit<typeof students.$inferInsert, 'institutionId' | 'userId' | 'createdAt'>>,
  ) {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      if (!Object.keys(input).length) return;
      const r = await tx
        .update(students)
        .set(input)
        .where(eq(students.userId, userId))
        .returning({ userId: students.userId });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.student_profile_updated',
        entityType: 'user',
        entityId: userId,
      });
    });
  }

  /**
   * Archive keeps every academic and financial record; the person simply cannot sign in until restored.
   * Owners cannot be archived. Sessions are revoked immediately.
   */
  setArchived(a: Actor, kind: 'student' | 'staff', userId: string, archived: boolean) {
    return this.db
      .withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
        const [m] = (
          await tx.execute<{ id: string; role: string; status: string }>(sql`
        select m.id, r.key as role, m.status from memberships m
        join membership_roles mr on mr.membership_id = m.id join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        where m.user_id = ${userId} limit 1`)
        ).rows;
        if (!m) throw new AppError('RESOURCE_NOT_FOUND');
        if (m.role === 'owner' || userId === a.userId)
          throw new AppError('AUTHZ_PERMISSION_DENIED');
        if (archived) {
          await tx.execute(sql`update memberships set status = 'suspended' where id = ${m.id}`);
        } else if (m.status === 'suspended') {
          await tx.execute(sql`update memberships set status = 'active' where id = ${m.id}`);
        }
        const at = archived ? new Date() : null;
        if (kind === 'student') {
          await tx.update(students).set({ archivedAt: at }).where(eq(students.userId, userId));
        } else {
          await tx
            .insert(staffProfiles)
            .values({ institutionId: a.institutionId, userId, archivedAt: at })
            .onConflictDoUpdate({
              target: [staffProfiles.institutionId, staffProfiles.userId],
              set: { archivedAt: at },
            });
        }
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: archived ? 'people.archived' : 'people.restored',
          entityType: 'user',
          entityId: userId,
          meta: { kind },
        });
        return { id: m.id, archived };
      })
      .then(async (r) => {
        if (archived) {
          await this.db.global((tx) =>
            tx
              .update(sessions)
              .set({ revokedAt: new Date(), revokedReason: 'archived' })
              .where(and(eq(sessions.userId, userId), sql`${sessions.revokedAt} is null`)),
          );
        }
        return r;
      });
  }

  /** Staff of any role (teacher, accountant, librarian, principal, administrator). Template roles are created on first use. */
  async addStaff(
    a: Actor,
    input: { name: string; email: string; roleKey: string },
    held: ReadonlySet<string>,
  ) {
    if (input.roleKey === 'teacher') return this.addTeacher(a, input);
    const tpl = ROLE_TEMPLATES.find((t) => t.key === input.roleKey);
    // Not a template: must be one of the institution's own custom roles (checked inside the transaction).
    if (tpl && !tpl.permissions.every((p) => held.has(p)))
      throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
    const email = input.email.trim().toLowerCase();
    const tempPassword = generateTempPassword();
    const passwordHash = await hashPassword(tempPassword);
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      if (tpl) await ensureRole(tx, a.institutionId, tpl);
      else {
        const [role] = await tx
          .select({ id: roles.id, key: roles.key })
          .from(roles)
          .where(eq(roles.key, input.roleKey));
        if (!role || role.key === 'owner')
          throw new AppError('VALIDATION_FAILED', [
            { path: 'roleKey', message: 'unknown staff role' },
          ]);
        const perms = await tx
          .select({ k: rolePermissions.permissionKey })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, role.id));
        if (!perms.every((p) => held.has(p.k))) throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
      }
      await this.assertEmailFree(tx, email);
      const userId = await this.createUser(tx, { name: input.name, email, passwordHash });
      const membershipId = await this.createMembership(tx, a, userId, input.roleKey, 'active');
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'people.staff_added',
        entityType: 'membership',
        entityId: membershipId,
        meta: { role: input.roleKey },
      });
      return { membershipId, email, tempPassword };
    });
  }

  listStudents(a: Actor, opts: { archived?: boolean } = {}) {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, async (tx) => {
      const r = await tx.execute<{
        membership_id: string;
        user_id: string;
        name: string;
        username: string | null;
        status: string;
        admission_no: string | null;
        gender: string | null;
        date_of_birth: string | null;
        phone: string | null;
        address: string | null;
        emergency_name: string | null;
        emergency_phone: string | null;
        archived_at: string | null;
        class_name: string | null;
        roll_no: string | null;
        guardians: { name: string; email: string | null; phone: string }[];
      }>(sql`
        select m.id as membership_id, s.user_id, u.display_name as name, li.username, m.status,
          s.admission_no, s.gender, s.date_of_birth::text, s.phone, s.address, s.emergency_name, s.emergency_phone, s.archived_at::text,
          (select c.name from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current join classes c on c.id = e.class_id
             where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1) as class_name,
          (select e.roll_no from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
             where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1) as roll_no,
          coalesce(json_agg(json_build_object('name', gu.display_name, 'email', gu.email, 'phone', g.phone))
            filter (where g.user_id is not null), '[]') as guardians
        from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
        join users u on u.id = s.user_id
        left join login_identifiers li on li.institution_id = s.institution_id and li.user_id = s.user_id
        left join guardian_links gl on gl.institution_id = s.institution_id and gl.student_user_id = s.user_id
        left join guardians g on g.institution_id = gl.institution_id and g.user_id = gl.guardian_user_id
        left join users gu on gu.id = g.user_id
        where ((s.archived_at is not null) = ${Boolean(opts.archived)})
        group by m.id, s.institution_id, s.user_id, u.display_name, li.username, m.status
        order by u.display_name`);
      return r.rows.map((x) => ({
        membershipId: x.membership_id,
        userId: x.user_id,
        name: x.name,
        username: x.username,
        status: x.status,
        admissionNo: x.admission_no,
        gender: x.gender,
        dateOfBirth: x.date_of_birth,
        phone: x.phone,
        address: x.address,
        emergencyName: x.emergency_name,
        emergencyPhone: x.emergency_phone,
        archivedAt: x.archived_at,
        className: x.class_name,
        rollNo: x.roll_no,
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

/** Creates a template role (with its permissions) in the institution if it does not exist yet. */
export async function ensureRole(
  tx: Tx,
  institutionId: string,
  tpl: { key: string; name: string; permissions: readonly string[] },
) {
  const [existing] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, tpl.key));
  if (existing) return existing.id;
  const [role] = await tx
    .insert(roles)
    .values({ institutionId, key: tpl.key, name: tpl.name, isSystem: true })
    .returning({ id: roles.id });
  if (!role) throw new Error('role insert failed');
  await tx
    .insert(rolePermissions)
    .values(
      tpl.permissions.map((permissionKey) => ({ institutionId, roleId: role.id, permissionKey })),
    );
  return role.id;
}
