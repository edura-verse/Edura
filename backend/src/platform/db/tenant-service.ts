import { recordAudit } from '../audit/audit.js';
import type { Actor } from '../authz/actor.js';
import type { Db, Tx } from './db.js';

/** Shared plumbing for tenant-scoped services: run inside RLS context, write audit rows. */
export abstract class TenantService {
  constructor(protected readonly db: Db) {}

  protected tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withTenant({ tenantId: a.institutionId, actorUserId: a.userId }, fn);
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

/** `sql` fragment helper: ids as a comma list. */
export { sql } from 'drizzle-orm';
