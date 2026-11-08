import { sql } from 'drizzle-orm';
import { recordAudit } from '../audit/audit.js';
import { type Actor, tenantCtx } from '../authz/actor.js';
import type { Db, Tx } from './db.js';

/** Shared plumbing for tenant-scoped services: run inside RLS context, write audit rows. */
export abstract class TenantService {
  constructor(protected readonly db: Db) {}

  protected tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  protected audit(
    tx: Tx,
    a: Actor,
    action: string,
    entityType?: string,
    entityId?: string,
    meta?: Record<string, unknown>,
  ) {
    return recordAudit(tx, {
      institutionId: a.institutionId,
      actorUserId: a.userId,
      action,
      entityType,
      entityId,
      meta,
    });
  }
}

/** Postgres constraint name behind a driver error (drizzle wraps the pg error in `cause`). */
export function pgConstraint(err: unknown): string | undefined {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const c = (e as { constraint?: unknown }).constraint;
    if (typeof c === 'string') return c;
  }
  return undefined;
}

/**
 * Spec §4.2: inside a campus a member is in scope when they hold an org-wide staff role (owner),
 * a staff role scoped to this campus, or are a student or guardian of this campus (`students` is
 * campus-owned, so RLS already limits it). At organization level everyone is in scope.
 * `m` is the memberships alias in the surrounding query (a code constant, never input).
 */
export const memberInScope = (m: string) =>
  sql.raw(`(
    current_setting('app.org_level', true) = 'on'
    or exists (select 1 from membership_roles mr
               join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
               where mr.membership_id = ${m}.id and r.key not in ('student', 'guardian')
                 and (mr.campus_id is null
                      or mr.campus_id = nullif(current_setting('app.campus_id', true), '')::uuid))
    or exists (select 1 from students s
               where s.institution_id = ${m}.institution_id and s.user_id = ${m}.user_id)
    or exists (select 1 from guardian_links gl
               join students s on s.institution_id = gl.institution_id and s.user_id = gl.student_user_id
               where gl.institution_id = ${m}.institution_id and gl.guardian_user_id = ${m}.user_id)
  )`);

/**
 * A role assignment applies at the current level: org-wide assignments everywhere, a campus's own
 * assignments inside that campus, and every assignment at organization level.
 * `mr` is the membership_roles alias in the surrounding query (a code constant, never input).
 */
export const roleApplies = (mr: string) =>
  sql.raw(`(
    ${mr}.campus_id is null
    or current_setting('app.org_level', true) = 'on'
    or ${mr}.campus_id = nullif(current_setting('app.campus_id', true), '')::uuid
  )`);

/** `sql` fragment helper: ids as a comma list. */
export { sql } from 'drizzle-orm';
