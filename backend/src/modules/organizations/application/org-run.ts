import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, type Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';

/**
 * Head-office work (os-s10): one transaction in the caller's own institute at organization level,
 * opened only for a Super Admin of the organization (checked here and again by the row-level
 * policies of every organization table). `fn` gets the organization id.
 */
export function orgRun<T>(db: Db, a: Actor, fn: (tx: Tx, orgId: string) => Promise<T>): Promise<T> {
  return db.withTenant(
    { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
    async (tx) => {
      const r = await tx.execute<{ id: string }>(sql`
        select organization_id as id from organization_admins
        where organization_id = current_org_id() and user_id = ${a.userId}`);
      const org = r.rows[0]?.id;
      if (!org) throw new AppError('ORG_SUPER_ADMIN_ONLY');
      return fn(tx, org);
    },
  );
}

/**
 * Runs `fn` inside another institute of the SAME organization (unknown or foreign id: not found),
 * then puts the transaction back in the caller's own institute so audit rows land there.
 */
export async function inInstitute<T>(
  tx: Tx,
  home: string,
  target: string,
  fn: () => Promise<T>,
): Promise<T> {
  const r = await tx.execute(
    sql`select 1 from institutions where id = ${target} and organization_id = current_org_id()`,
  );
  if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  await tx.execute(sql`select set_config('app.tenant_id', ${target}, true)`);
  try {
    return await fn();
  } finally {
    await tx.execute(sql`select set_config('app.tenant_id', ${home}, true)`);
  }
}
