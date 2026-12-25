import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { ROLE_TEMPLATES } from '../../../platform/authz/permissions.js';
import { membershipRoles, rolePermissions, roles } from '../../../platform/authz/schema.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { memberInScope, roleApplies, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { assertHeadroom, assertRoomToRestore } from '../../billing/application/billing.service.js';
import { AccessCache } from '../../identity/application/sessions.service.js';
import { sessions } from '../../identity/infrastructure/schema.js';
import { ensureTemplateRole } from '../../tenancy/application/tenancy.service.js';
import { memberships } from '../../tenancy/infrastructure/schema.js';
import { assertNotAbove, assignmentCampus } from './people.service.js';

/** Platform accounts of one institution: who they are, their roles, whether they can sign in. */
@Injectable()
export class MembersService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(AccessCache) private readonly accessCache: AccessCache,
  ) {
    super(db);
  }

  list(a: Actor) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        user_id: string;
        name: string;
        email: string | null;
        username: string | null;
        status: string;
        roles: { id: string; key: string; name: string; campus: string | null }[];
      }>(sql`
        select m.user_id, u.display_name as name, u.email, li.username, m.status,
          coalesce(json_agg(json_build_object('id', r.id, 'key', r.key, 'name', r.name, 'campus', c.name)) filter (where r.id is not null), '[]') as roles
        from memberships m join users u on u.id = m.user_id
        left join login_identifiers li on li.institution_id = m.institution_id and li.user_id = m.user_id
        left join membership_roles mr on mr.membership_id = m.id and ${roleApplies('mr')}
        left join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        left join campuses c on c.institution_id = mr.institution_id and c.id = mr.campus_id
        where ${memberInScope('m')}
        group by m.user_id, u.display_name, u.email, li.username, m.status order by u.display_name`);
      return r.rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        email: x.email,
        username: x.username,
        status: x.status,
        roles: x.roles,
      }));
    });
  }

  /** Standard roles (administrator, principal, accountant, librarian) the institution has not added yet. */
  templates(a: Actor) {
    return this.tenant(a, async (tx) => {
      const have = new Set((await tx.select({ key: roles.key }).from(roles)).map((r) => r.key));
      return ROLE_TEMPLATES.map((t) => ({
        key: t.key,
        name: t.name,
        permissions: t.permissions,
        added: have.has(t.key),
      }));
    });
  }

  async addTemplate(a: Actor, key: string, held: ReadonlySet<string>) {
    const tpl = ROLE_TEMPLATES.find((t) => t.key === key);
    if (!tpl) throw new AppError('RESOURCE_NOT_FOUND');
    // Same rule as custom roles: you cannot create a role more powerful than yourself.
    if (!tpl.permissions.every((p) => held.has(p))) throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
    const id = await ensureTemplateRole(this.db, a.institutionId, a.userId, tpl);
    return this.tenant(a, async (tx) => {
      await this.audit(tx, a, 'role.template_added', 'role', id, { key });
      return { id };
    });
  }

  private async guard(tx: Tx, a: Actor, held: ReadonlySet<string>, userId: string) {
    // Someone outside this campus is reported as not found, never as "exists but forbidden".
    const [m] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), memberInScope('memberships')));
    if (!m) throw new AppError('RESOURCE_NOT_FOUND');
    // Only someone holding everything they hold manages them; Owners only by Owners.
    return { membershipId: m.id, isOwner: await assertNotAbove(tx, a, m.id, held) };
  }

  /** Grant a role. The actor must hold every permission the role carries and cannot grant Owner. */
  async assignRole(a: Actor, held: ReadonlySet<string>, userId: string, roleId: string) {
    await this.tenant(a, async (tx) => {
      const g = await this.guard(tx, a, held, userId);
      const [role] = await tx.select().from(roles).where(eq(roles.id, roleId));
      if (!role) throw new AppError('RESOURCE_NOT_FOUND');
      if (role.key === 'owner') throw new AppError('AUTHZ_PERMISSION_DENIED');
      const perms = (
        await tx
          .select({ k: rolePermissions.permissionKey })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, roleId))
      ).map((p) => p.k);
      if (!perms.every((p) => held.has(p))) throw new AppError('ROLE_GRANT_EXCEEDS_HELD');
      // A new teacher or student counts against the plan's limits.
      const kind = role.key === 'teacher' ? 'teachers' : role.key === 'student' ? 'students' : null;
      if (kind) {
        const has = await tx.execute(
          sql`select 1 from membership_roles where membership_id = ${g.membershipId} and role_id = ${roleId}`,
        );
        if (!has.rows.length) await assertHeadroom(tx, a.institutionId, kind);
      }
      await tx
        .insert(membershipRoles)
        .values({
          institutionId: a.institutionId,
          membershipId: g.membershipId,
          roleId,
          campusId: assignmentCampus(a, role.key),
        })
        .onConflictDoNothing();
      await this.audit(tx, a, 'member.role_assigned', 'user', userId, { role: role.key });
    });
    await this.accessCache.forgetInstitution(a.institutionId);
  }

  /**
   * Moves a staff member: their staff roles (never Owner) now apply in exactly these campuses.
   * Organization level only, so every campus is visible; the caller checks the campuses are theirs.
   */
  async setStaffCampuses(a: Actor, held: ReadonlySet<string>, userId: string, campusIds: string[]) {
    if ('campusId' in a.campus) throw new AppError('CAMPUS_NOT_ALLOWED');
    await this.tenant(a, async (tx) => {
      const g = await this.guard(tx, a, held, userId);
      if (g.isOwner) throw new AppError('AUTHZ_PERMISSION_DENIED');
      const staffRoles = (
        await tx.execute<{ role_id: string }>(sql`
          select distinct mr.role_id from membership_roles mr
          join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
          where mr.membership_id = ${g.membershipId} and r.key not in ('student', 'guardian')`)
      ).rows.map((r) => r.role_id);
      if (!staffRoles.length) throw new AppError('RESOURCE_NOT_FOUND');
      await tx
        .delete(membershipRoles)
        .where(
          and(
            eq(membershipRoles.membershipId, g.membershipId),
            inArray(membershipRoles.roleId, staffRoles),
          ),
        );
      await tx.insert(membershipRoles).values(
        staffRoles.flatMap((roleId) =>
          campusIds.map((campusId) => ({
            institutionId: a.institutionId,
            membershipId: g.membershipId,
            roleId,
            campusId,
          })),
        ),
      );
      await this.audit(tx, a, 'member.campuses_set', 'user', userId, { campusIds });
    });
    // Their open sessions re-check access on the next request (and leave a campus they lost).
    await this.accessCache.forgetInstitution(a.institutionId);
  }

  async removeRole(a: Actor, held: ReadonlySet<string>, userId: string, roleId: string) {
    await this.tenant(a, async (tx) => {
      const g = await this.guard(tx, a, held, userId);
      const [role] = await tx.select().from(roles).where(eq(roles.id, roleId));
      if (!role) throw new AppError('RESOURCE_NOT_FOUND');
      if (role.key === 'owner') throw new AppError('AUTHZ_PERMISSION_DENIED'); // an institution always keeps its owner
      // Only the assignments that apply here: org-wide ones, and this campus's own.
      await tx
        .delete(membershipRoles)
        .where(
          and(
            eq(membershipRoles.membershipId, g.membershipId),
            eq(membershipRoles.roleId, roleId),
            roleApplies('membership_roles'),
          ),
        );
      await this.audit(tx, a, 'member.role_removed', 'user', userId, { role: role.key });
    });
    await this.accessCache.forgetInstitution(a.institutionId);
  }

  /** Activate or deactivate sign-in for one member. Deactivating revokes their live sessions. */
  async setStatus(
    a: Actor,
    held: ReadonlySet<string>,
    userId: string,
    status: 'active' | 'suspended',
  ) {
    if (userId === a.userId) throw new AppError('AUTHZ_PERMISSION_DENIED');
    await this.tenant(a, async (tx) => {
      const g = await this.guard(tx, a, held, userId);
      if (g.isOwner) throw new AppError('AUTHZ_PERMISSION_DENIED');
      // Only an active or deactivated account can be switched. Someone still waiting for payment
      // approval is released by that approval alone, never from this screen.
      const [cur] = await tx
        .select({ status: memberships.status })
        .from(memberships)
        .where(eq(memberships.id, g.membershipId));
      if (cur?.status !== 'active' && cur?.status !== 'suspended')
        throw new AppError('AUTHZ_PERMISSION_DENIED');
      if (status === 'active' && cur.status === 'suspended')
        await assertRoomToRestore(tx, a.institutionId, g.membershipId);
      await tx.update(memberships).set({ status }).where(eq(memberships.id, g.membershipId));
      await this.audit(
        tx,
        a,
        status === 'active' ? 'member.activated' : 'member.deactivated',
        'user',
        userId,
      );
    });
    await this.accessCache.forgetInstitution(a.institutionId);
    if (status === 'suspended') {
      await this.db.global((tx) =>
        tx
          .update(sessions)
          .set({ revokedAt: new Date(), revokedReason: 'deactivated' })
          .where(
            and(
              eq(sessions.userId, userId),
              eq(sessions.activeInstitutionId, a.institutionId),
              sql`${sessions.revokedAt} is null`,
            ),
          ),
      );
    }
  }

  /** Recent sign-ins to THIS institution only (sessions carry the institution they were opened for). */
  async loginHistory(a: Actor, held: ReadonlySet<string>, userId: string) {
    await this.tenant(a, (tx) => this.guard(tx, a, held, userId));
    return this.db.global(async (tx) =>
      (
        await tx
          .select({ at: sessions.createdAt, ip: sessions.ip, userAgent: sessions.userAgent })
          .from(sessions)
          .where(
            and(eq(sessions.userId, userId), eq(sessions.activeInstitutionId, a.institutionId)),
          )
          .orderBy(sql`created_at desc`)
          .limit(20)
      ).map((s) => ({ at: s.at, ip: s.ip, device: s.userAgent?.slice(0, 80) ?? null })),
    );
  }
}
