import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { PERMISSIONS } from '../../../platform/authz/permissions.js';
import { membershipRoles, rolePermissions, roles } from '../../../platform/authz/schema.js';
import { Db } from '../../../platform/db/db.js';
import { assertPasswordPolicy, hashPassword } from '../../identity/application/password.js';
import { credentials, users } from '../../identity/infrastructure/schema.js';
import { institutions, memberships, platformAuditLog } from '../infrastructure/schema.js';

export interface CreateInstitutionInput {
  slug: string;
  legalName: string;
  type?: 'school' | 'college' | 'academy' | 'tuition_center' | 'institute' | 'other';
  status?: 'pending' | 'active';
  owner: { email: string; displayName: string; password: string };
}

export interface MembershipSummary {
  membershipId: string;
  institutionId: string;
  slug: string;
  name: string;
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
        const [inst] = await tx
          .insert(institutions)
          .values({
            slug: input.slug,
            legalName: input.legalName,
            type: input.type ?? 'school',
            status: input.status ?? 'active',
          })
          .returning();
        if (!inst) throw new Error('institution insert failed');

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

        const [membership] = await tx
          .insert(memberships)
          .values({ institutionId: inst.id, userId: user.id })
          .returning();
        if (!membership) throw new Error('membership insert failed');
        await tx
          .insert(membershipRoles)
          .values({ institutionId: inst.id, membershipId: membership.id, roleId: ownerRole.id });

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
        return { institutionId: inst.id, ownerUserId: user.id, ownerMembershipId: membership.id };
      },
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
            eq(memberships.status, 'active'),
            eq(institutions.status, 'active'),
          ),
        ),
    );
  }

  /** Permission keys and MFA requirement for a membership, read inside the tenant context. */
  accessFor(
    institutionId: string,
    userId: string,
    membershipId: string,
  ): Promise<{ permissions: Set<string>; mfaRequired: boolean }> {
    return this.db.withTenant({ tenantId: institutionId, actorUserId: userId }, async (tx) => {
      const rows = await tx.execute<{ permission_key: string }>(sql`
        select distinct rp.permission_key
        from membership_roles mr
        join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
        where mr.membership_id = ${membershipId}`);
      const mfa = await tx.execute<{ required: boolean }>(sql`
        select coalesce(bool_or(r.requires_mfa), false) as required
        from membership_roles mr
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        where mr.membership_id = ${membershipId}`);
      return {
        permissions: new Set(rows.rows.map((r) => r.permission_key)),
        mfaRequired: mfa.rows[0]?.required ?? false,
      };
    });
  }
}
