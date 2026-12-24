import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { ROLE_TEMPLATES } from '../../../platform/authz/permissions.js';
import { membershipRoles } from '../../../platform/authz/schema.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { pgConstraint } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  activeCampuses,
  assertCampusRoom,
  currentPlan,
  lockCampuses,
} from '../../billing/application/billing.service.js';
import { AccessCache } from '../../identity/application/sessions.service.js';
import { campuses, memberships } from '../infrastructure/schema.js';
import { ensureTemplateRole } from './tenancy.service.js';

export const CAMPUS_ADMIN = ROLE_TEMPLATES.find((t) => t.key === 'campus_admin') as {
  key: string;
  name: string;
  permissions: string[];
};

/** Spec 2026-12-05: where a campus is, its school networks and its hours. */
export interface CampusLocation {
  lat: number | null;
  lng: number | null;
  radiusM: number;
  wifiIps: string[];
  requireWifi: boolean;
  staffArriveBy: string | null;
  lateGraceMin: number;
  schoolStarts: string | null;
  schoolEnds: string | null;
}

export interface CampusRow {
  id: string;
  name: string;
  code: string;
  address: string | null;
  status: 'active' | 'archived';
  students: number;
  staff: number;
  administrators: { userId: string; name: string; email: string | null }[];
}

/**
 * Spec §4.4 `/admin/campuses` (permission `campuses:manage`, owner only by default): create,
 * rename, archive and restore campuses, and appoint or remove vice administrators (the Campus
 * Administrator role scoped to one campus). Campus management is organization-level work, so
 * these run at organization scope (pinned ALL_CAMPUSES use) whichever campus the caller is in.
 */
@Injectable()
export class CampusesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AccessCache) private readonly accessCache: AccessCache,
  ) {}

  private org<T>(a: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withTenant(
      { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
      fn,
    );
  }

  private audit(tx: Tx, a: Actor, action: string, id: string, meta?: Record<string, unknown>) {
    return recordAudit(tx, {
      institutionId: a.institutionId,
      actorUserId: a.userId,
      action,
      entityType: 'campus',
      entityId: id,
      meta,
    });
  }

  list(a: Actor): Promise<CampusRow[]> {
    return this.org(a, async (tx) => {
      const r = await tx.execute<{
        id: string;
        name: string;
        code: string;
        address: string | null;
        status: 'active' | 'archived';
        students: number;
        staff: number;
        administrators: CampusRow['administrators'];
      }>(sql`
        select c.id, c.name, c.code, c.address, c.status,
          (select count(*)::int from students s where s.campus_id = c.id and s.archived_at is null) as students,
          (select count(distinct mr.membership_id)::int from membership_roles mr
             join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
             where mr.campus_id = c.id and r.key not in ('student', 'guardian')) as staff,
          coalesce((select json_agg(json_build_object('userId', m.user_id, 'name', u.display_name, 'email', u.email) order by u.display_name)
             from membership_roles mr
             join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id and r.key = ${CAMPUS_ADMIN.key}
             join memberships m on m.id = mr.membership_id
             join users u on u.id = m.user_id
             where mr.campus_id = c.id), '[]') as administrators
        from campuses c
        order by c.status = 'archived', c.created_at`);
      return r.rows;
    });
  }

  async create(a: Actor, input: { name: string; code: string; address?: string | null }) {
    try {
      const row = await this.org(a, async (tx) => {
        await lockCampuses(tx, a.institutionId);
        const plan = await currentPlan(tx, a.institutionId);
        assertCampusRoom(plan.maxCampuses, (await activeCampuses(tx)) + 1);
        const [c] = await tx
          .insert(campuses)
          .values({
            institutionId: a.institutionId,
            name: input.name,
            code: input.code,
            address: input.address ?? null,
          })
          .returning({ id: campuses.id });
        if (!c) throw new Error('campus insert failed');
        await this.audit(tx, a, 'campus.created', c.id, { name: input.name, code: input.code });
        return c;
      });
      // The new campus must appear in everyone's switcher on their next request.
      await this.accessCache.forgetInstitution(a.institutionId);
      return row;
    } catch (e) {
      if (pgConstraint(e) === 'campuses_tenant_code_key') throw new AppError('CAMPUS_CODE_TAKEN');
      throw e;
    }
  }

  async update(a: Actor, id: string, input: { name?: string; address?: string | null }) {
    await this.org(a, async (tx) => {
      const r = await tx
        .update(campuses)
        .set(input)
        .where(eq(campuses.id, id))
        .returning({ id: campuses.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'campus.updated', id, input);
    });
    await this.accessCache.forgetInstitution(a.institutionId);
  }

  /**
   * Archived campuses keep all their data; nobody can work in them (sessions inside fall back to
   * their default level on the next request), so nothing new is created there.
   */
  async setArchived(a: Actor, id: string, archived: boolean) {
    await this.org(a, async (tx) => {
      // Serialise status changes per organization so two archives cannot leave zero campuses.
      await lockCampuses(tx, a.institutionId);
      const [c] = await tx.select().from(campuses).where(eq(campuses.id, id));
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      if (!archived && c.status === 'archived') {
        const plan = await currentPlan(tx, a.institutionId);
        assertCampusRoom(plan.maxCampuses, (await activeCampuses(tx)) + 1);
      }
      if (archived && c.status === 'active') {
        const [{ n } = { n: 0 }] = (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from campuses where status = 'active'`,
          )
        ).rows;
        if (n <= 1) throw new AppError('CAMPUS_LAST_ACTIVE');
      }
      await tx
        .update(campuses)
        .set({ status: archived ? 'archived' : 'active' })
        .where(eq(campuses.id, id));
      await this.audit(tx, a, archived ? 'campus.archived' : 'campus.restored', id);
    });
    await this.accessCache.forgetInstitution(a.institutionId);
  }

  /** Every campus with its location, networks and hours (settings:manage). */
  locations(a: Actor) {
    return this.org(a, (tx) =>
      tx
        .select({
          id: campuses.id,
          name: campuses.name,
          status: campuses.status,
          lat: campuses.lat,
          lng: campuses.lng,
          radiusM: campuses.radiusM,
          wifiIps: campuses.wifiIps,
          requireWifi: campuses.requireWifi,
          staffArriveBy: campuses.staffArriveBy,
          lateGraceMin: campuses.lateGraceMin,
          schoolStarts: campuses.schoolStarts,
          schoolEnds: campuses.schoolEnds,
        })
        .from(campuses)
        .orderBy(campuses.createdAt),
    );
  }

  /** Saves a campus's location, networks and hours (only the fields given). */
  async setLocation(a: Actor, id: string, input: Partial<CampusLocation>) {
    await this.org(a, async (tx) => {
      const r = await tx
        .update(campuses)
        .set(input)
        .where(eq(campuses.id, id))
        .returning({ id: campuses.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'campus.location_updated', id, input);
    });
  }

  /** Adds the caller's own network address ("Add this network"). */
  async addNetwork(a: Actor, id: string, key: string) {
    await this.org(a, async (tx) => {
      const r = await tx
        .update(campuses)
        .set({
          wifiIps: sql`case when ${key} = any(${campuses.wifiIps}) then ${campuses.wifiIps} else array_append(${campuses.wifiIps}, ${key}) end`,
        })
        .where(eq(campuses.id, id))
        .returning({ id: campuses.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'campus.network_added', id, { network: key });
    });
  }

  /** The campus must exist and be active before anyone can be appointed to it. */
  async assertActive(a: Actor, id: string) {
    const [c] = await this.org(a, (tx) =>
      tx.select({ status: campuses.status }).from(campuses).where(eq(campuses.id, id)),
    );
    if (!c) throw new AppError('RESOURCE_NOT_FOUND');
    if (c.status !== 'active') throw new AppError('CAMPUS_ARCHIVED');
  }

  /** The Campus Administrator role, shared by every campus (created on first use). */
  campusAdminRole(a: Actor) {
    return ensureTemplateRole(this.db, a.institutionId, a.userId, CAMPUS_ADMIN);
  }

  /** Makes an existing staff member a vice administrator of this campus. */
  async appointExisting(a: Actor, campusId: string, userId: string) {
    await this.assertActive(a, campusId);
    const roleId = await this.campusAdminRole(a);
    await this.org(a, async (tx) => {
      const [m] = await tx
        .select({ id: memberships.id, status: memberships.status })
        .from(memberships)
        .where(eq(memberships.userId, userId));
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      const keys = (
        await tx.execute<{ key: string }>(sql`
          select r.key from membership_roles mr
          join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
          where mr.membership_id = ${m.id}`)
      ).rows.map((r) => r.key);
      // Staff only: students and guardians cannot run a campus; owners already run every campus.
      const staff = keys.some((k) => k !== 'student' && k !== 'guardian');
      if (!staff || keys.includes('owner') || m.status !== 'active') {
        throw new AppError('VALIDATION_FAILED', [
          { path: 'userId', message: 'choose an active staff member who is not the owner' },
        ]);
      }
      await tx
        .insert(membershipRoles)
        .values({ institutionId: a.institutionId, membershipId: m.id, roleId, campusId })
        .onConflictDoNothing();
      await this.audit(tx, a, 'campus.admin_appointed', campusId, { userId });
    });
    await this.accessCache.forgetInstitution(a.institutionId);
  }

  /** Removes the vice administrator role in this campus only; their other roles stay. */
  async removeAdmin(a: Actor, campusId: string, userId: string) {
    const roleId = await this.campusAdminRole(a);
    await this.org(a, async (tx) => {
      const [m] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(eq(memberships.userId, userId));
      if (!m) throw new AppError('RESOURCE_NOT_FOUND');
      const r = await tx
        .delete(membershipRoles)
        .where(
          and(
            eq(membershipRoles.membershipId, m.id),
            eq(membershipRoles.roleId, roleId),
            eq(membershipRoles.campusId, campusId),
          ),
        )
        .returning({ id: membershipRoles.membershipId });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'campus.admin_removed', campusId, { userId });
    });
    await this.accessCache.forgetInstitution(a.institutionId);
  }

  /** Active staff (not owners, students or guardians) who could be appointed. */
  candidates(a: Actor) {
    return this.org(a, async (tx) => {
      const r = await tx.execute<{ user_id: string; name: string; email: string | null }>(sql`
        select m.user_id, u.display_name as name, u.email
        from memberships m join users u on u.id = m.user_id
        where m.status = 'active'
          and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                      where mr.membership_id = m.id and r.key not in ('student', 'guardian'))
          and not exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                          where mr.membership_id = m.id and r.key = 'owner')
        order by u.display_name`);
      return r.rows.map((x) => ({ userId: x.user_id, name: x.name, email: x.email }));
    });
  }
}
