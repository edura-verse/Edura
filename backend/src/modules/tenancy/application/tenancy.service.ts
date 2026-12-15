import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import {
  INSTITUTE_ADMIN,
  MEMBER_ROLES,
  PERMISSIONS,
  ROLE_TEMPLATES,
  TEACHER_PERMISSIONS,
} from '../../../platform/authz/permissions.js';
import { membershipRoles, rolePermissions, roles } from '../../../platform/authz/schema.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { assertPasswordPolicy, hashPassword } from '../../identity/application/password.js';
import { credentials, users } from '../../identity/infrastructure/schema.js';
import {
  campuses,
  institutions,
  memberships,
  organizationAdmins,
  organizations,
  platformAuditLog,
} from '../infrastructure/schema.js';

export interface CreateInstitutionInput {
  slug: string;
  legalName: string;
  type?: 'school' | 'college' | 'academy' | 'tuition_center' | 'institute' | 'other';
  status?: 'pending' | 'active';
  owner: { email: string; displayName: string; password: string };
}

export interface CampusAccess {
  /** Holds an org-wide (not student/guardian) role: may work in every campus and at org level. */
  orgWide: boolean;
  /** Active campuses this member may work in, by name. */
  campuses: { id: string; name: string }[];
}

export interface MembershipSummary {
  membershipId: string;
  institutionId: string;
  slug: string;
  name: string;
}

/**
 * Keys only Edura's own (is_system) roles may carry: code treats them as identity (owner, institute
 * administrator, ...). A custom role can never take one (RolesController), and key checks also
 * require is_system, so a custom role that holds one from before cannot pass for the real role.
 */
export const RESERVED_ROLE_KEYS: readonly string[] = [
  'owner',
  ...MEMBER_ROLES.map((r) => r.key),
  INSTITUTE_ADMIN.key,
  ...ROLE_TEMPLATES.map((t) => t.key),
];

const list = (xs: readonly string[]) =>
  sql`array[${sql.join(
    xs.map((p) => sql`${p}`),
    sql`, `,
  )}]::text[]`;

/**
 * Standard (template) roles are shared definitions, one per organization and assignable in every
 * campus, so they are created at organization level (campus NULL) whichever campus the actor is
 * in. Trusted internal write (pinned ALL_CAMPUSES use): the definitions are code-owned and the
 * caller has already checked that the actor holds every permission the role carries.
 */
export async function ensureTemplateRole(
  db: Db,
  institutionId: string,
  actorUserId: string,
  tpl: { key: string; name: string; permissions: readonly string[]; requiresMfa?: boolean },
): Promise<string> {
  const ctx = { tenantId: institutionId, actorUserId, campus: ALL_CAMPUSES };
  return db.withTenant(ctx, async (tx) => {
    const find = async () =>
      (
        await tx
          .select({ id: roles.id })
          .from(roles)
          .where(and(eq(roles.key, tpl.key), eq(roles.isSystem, true)))
      )[0]?.id;
    const existing = await find();
    if (existing) return existing;
    const [role] = await tx
      .insert(roles)
      .values({
        institutionId,
        campusId: null,
        key: tpl.key,
        name: tpl.name,
        isSystem: true,
        requiresMfa: tpl.requiresMfa ?? false,
      })
      .onConflictDoNothing()
      .returning({ id: roles.id });
    if (!role) {
      // Created concurrently by another request.
      const id = await find();
      if (!id) throw new Error('role insert failed');
      return id;
    }
    await tx
      .insert(rolePermissions)
      .values(
        tpl.permissions.map((permissionKey) => ({ institutionId, roleId: role.id, permissionKey })),
      );
    return role.id;
  });
}

@Injectable()
export class TenancyService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Platform-only: creates an institution, its Owner role, and the first owner membership. */
  async createInstitution(input: CreateInstitutionInput, platformActor: string) {
    const email = input.owner.email.trim().toLowerCase();
    assertPasswordPolicy(input.owner.password, email);
    const passwordHash = await hashPassword(input.owner.password);
    return this.db.withPlatform(
      { actor: platformActor, action: 'institution.create', reason: `create ${input.slug}` },
      async (tx) => {
        // A new organization of one; the owner becomes its Super Admin (below).
        const [org] = await tx
          .insert(organizations)
          .values({ name: input.legalName })
          .returning({ id: organizations.id });
        if (!org) throw new Error('organization insert failed');
        const [inst] = await tx
          .insert(institutions)
          .values({
            organizationId: org.id,
            slug: input.slug,
            legalName: input.legalName,
            type: input.type ?? 'school',
            status: input.status ?? 'active',
          })
          .returning();
        if (!inst) throw new Error('institution insert failed');
        const [campus] = await tx
          .insert(campuses)
          .values({ institutionId: inst.id, name: 'Main campus', code: 'main' })
          .returning({ id: campuses.id });
        if (!campus) throw new Error('campus insert failed');

        let [user] = await tx.select().from(users).where(eq(users.email, email));
        if (!user) {
          [user] = await tx
            .insert(users)
            .values({ email, displayName: input.owner.displayName })
            .returning();
          if (!user) throw new Error('user insert failed');
          await tx.insert(credentials).values({ userId: user.id, passwordHash });
        }

        const [ownerRole] = await tx
          .insert(roles)
          .values({
            institutionId: inst.id,
            key: 'owner',
            name: 'Owner',
            isSystem: true,
            requiresMfa: true,
          })
          .returning();
        if (!ownerRole) throw new Error('role insert failed');
        await tx.insert(rolePermissions).values(
          PERMISSIONS.map((p) => ({
            institutionId: inst.id,
            roleId: ownerRole.id,
            permissionKey: p,
          })),
        );

        const memberRoles = await tx
          .insert(roles)
          .values(MEMBER_ROLES.map((r) => ({ institutionId: inst.id, ...r, isSystem: true })))
          .returning();
        const teacherRole = memberRoles.find((r) => r.key === 'teacher');
        if (teacherRole) {
          await tx.insert(rolePermissions).values(
            TEACHER_PERMISSIONS.map((p) => ({
              institutionId: inst.id,
              roleId: teacherRole.id,
              permissionKey: p,
            })),
          );
        }

        const [membership] = await tx
          .insert(memberships)
          .values({ institutionId: inst.id, userId: user.id })
          .returning();
        if (!membership) throw new Error('membership insert failed');
        await tx
          .insert(membershipRoles)
          .values({ institutionId: inst.id, membershipId: membership.id, roleId: ownerRole.id });
        await tx.insert(organizationAdmins).values({ organizationId: org.id, userId: user.id });

        await recordAudit(tx, {
          institutionId: inst.id,
          action: 'institution.created',
          entityType: 'institution',
          entityId: inst.id,
          meta: { by: platformActor },
        });
        await tx.insert(platformAuditLog).values({
          actor: platformActor,
          action: 'institution.created',
          reason: `create ${input.slug}`,
          targetInstitutionId: inst.id,
        });
        return {
          institutionId: inst.id,
          ownerUserId: user.id,
          ownerMembershipId: membership.id,
          campusId: campus.id,
        };
      },
    );
  }

  /**
   * Public sign-up: one database function creates the institution, its Owner role and the first
   * administrator in a single transaction (migration 0003). The API never holds the platform role.
   */
  async signUpInstitution(input: {
    slug: string;
    legalName: string;
    type: NonNullable<CreateInstitutionInput['type']>;
    owner: { email: string; displayName: string; password: string };
  }): Promise<{ institutionId: string; userId: string }> {
    const email = input.owner.email.trim().toLowerCase();
    assertPasswordPolicy(input.owner.password, email);
    const passwordHash = await hashPassword(input.owner.password);
    try {
      const r = await this.db.global((tx) =>
        tx.execute<{ o_institution_id: string; o_user_id: string }>(sql`
          select * from signup_institution(
            ${input.slug}, ${input.legalName}, ${input.type}, ${email},
            ${input.owner.displayName}, ${passwordHash}, ${list(PERMISSIONS)}, ${list(TEACHER_PERMISSIONS)})`),
      );
      const row = r.rows[0];
      if (!row) throw new Error('signup returned no row');
      return { institutionId: row.o_institution_id, userId: row.o_user_id };
    } catch (e) {
      // A taken email and a taken school code answer the same, so sign-up is no email oracle.
      const cause = (e as { cause?: { code?: string } }).cause ?? {};
      if (cause.code === 'EDU01' || cause.code === 'EDU02' || cause.code === '23505')
        throw new AppError('SIGNUP_UNAVAILABLE');
      throw e;
    }
  }

  /** Registration's address, city, phone and contact email, kept as the school's settings. */
  saveContact(
    institutionId: string,
    userId: string,
    c: { address: string; city: string; phone: string; email: string },
  ) {
    const ctx = { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES };
    return this.db.withTenant(ctx, (tx) =>
      tx.execute(sql`
        insert into institution_settings (institution_id, address, city, phone, email)
        values (${institutionId}, ${c.address}, ${c.city}, ${c.phone}, ${c.email})
        on conflict (institution_id) do update set address = excluded.address, city = excluded.city,
          phone = excluded.phone, email = excluded.email, updated_at = now()`),
    );
  }

  /** A user's own active memberships in active institutions (RLS own_memberships policy). */
  listActiveMemberships(userId: string): Promise<MembershipSummary[]> {
    return this.db.withUser(userId, (tx) =>
      tx
        .select({
          membershipId: memberships.id,
          institutionId: institutions.id,
          slug: institutions.slug,
          name: institutions.legalName,
        })
        .from(memberships)
        .innerJoin(institutions, eq(institutions.id, memberships.institutionId))
        .where(
          and(
            eq(memberships.userId, userId),
            // Alumni still sign in, read-only (AuthContext.readOnly).
            inArray(memberships.status, ['active', 'alumni']),
            eq(institutions.status, 'active'),
          ),
        ),
    );
  }

  /** Role keys a membership holds in any campus (the sign-in door check; trusted internal read). */
  roleKeys(institutionId: string, userId: string, membershipId: string): Promise<string[]> {
    const ctx = { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES };
    return this.db.withTenant(ctx, async (tx) => {
      const r = await tx.execute<{ key: string }>(sql`
        select distinct r.key from membership_roles mr
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where mr.membership_id = ${membershipId}`);
      return r.rows.map((x) => x.key);
    });
  }

  /** Permission keys and MFA requirement for a membership, read inside the tenant context. */
  /** Spec §4.2: where this member may work. Trusted internal read (pinned ALL_CAMPUSES use). */
  campusAccess(institutionId: string, userId: string, membershipId: string): Promise<CampusAccess> {
    const ctx = { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES };
    return this.db.withTenant(ctx, async (tx) => {
      const r = await tx.execute<{
        org_wide: boolean;
        scoped: string[] | null;
        own: string[] | null;
      }>(sql`
        select
          coalesce(bool_or(mr.campus_id is null and r.key not in ('student', 'guardian')), false) as org_wide,
          (array_agg(mr.campus_id) filter (where mr.campus_id is not null))::text[] as scoped,
          -- a student's own campus; a guardian's linked children's campuses
          (select array_agg(distinct s.campus_id)::text[] from students s
            where s.user_id = ${userId}
               or s.user_id in (select gl.student_user_id from guardian_links gl where gl.guardian_user_id = ${userId})) as own
        from membership_roles mr
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where mr.membership_id = ${membershipId}`);
      const row = r.rows[0];
      const orgWide = row?.org_wide ?? false;
      const ids = new Set([...(row?.scoped ?? []), ...(row?.own ?? [])]);
      const all = await tx.execute<{ id: string; name: string }>(
        sql`select id, name from campuses where status = 'active' order by name`,
      );
      return { orgWide, campuses: all.rows.filter((c) => orgWide || ids.has(c.id)) };
    });
  }

  /**
   * Permissions of the roles that apply at this level (campusId null = organization level).
   * `staffMfa` (from MFA_STAFF_ENFORCED_FROM): every role needs two-step verification except Edura's
   * own student and guardian roles, so a membership is exempt only when all its roles are those.
   */
  accessFor(
    institutionId: string,
    userId: string,
    membershipId: string,
    campusId: string | null,
    staffMfa = false,
  ): Promise<{ permissions: Set<string>; mfaRequired: boolean; roles: string[] }> {
    // membership_roles / role_permissions are org-only; read-only
    const ctx = { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES };
    return this.db.withTenant(ctx, async (tx) => {
      const rows = await tx.execute<{ permission_key: string }>(sql`
        select distinct rp.permission_key
        from membership_roles mr
        join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
        where mr.membership_id = ${membershipId}
          and (mr.campus_id is null or mr.campus_id = ${campusId}::uuid)`);
      const mfa = await tx.execute<{ required: boolean }>(sql`
        select coalesce(bool_or(r.requires_mfa or (${staffMfa}
          and not (r.is_system and r.key in ('student', 'guardian')))), false) as required
        from membership_roles mr
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where mr.membership_id = ${membershipId}
          and (mr.campus_id is null or mr.campus_id = ${campusId}::uuid)`);
      // A reserved key (owner, institute_admin, ...) counts only on Edura's own role.
      const keys = await tx.execute<{ key: string }>(sql`
        select r.key from membership_roles mr
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where mr.membership_id = ${membershipId}
          and (mr.campus_id is null or mr.campus_id = ${campusId}::uuid)
          and (r.is_system or r.key <> all(${list(RESERVED_ROLE_KEYS)}))
        order by r.key`);
      return {
        permissions: new Set(rows.rows.map((r) => r.permission_key)),
        mfaRequired: mfa.rows[0]?.required ?? false,
        roles: keys.rows.map((r) => r.key),
      };
    });
  }
}
