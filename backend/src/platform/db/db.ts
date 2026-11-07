import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export type Database = NodePgDatabase;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, what: string): void {
  if (!UUID_RE.test(value)) throw new Error(`${what} must be a UUID`);
}

/**
 * Which campus rows a transaction may touch (spec §4.3). Inside a campus: exactly that campus.
 * orgLevel: every campus of the tenant (organization level, or a pinned trusted internal read).
 */
export type CampusScope = { campusId: string } | { orgLevel: true };
export const ALL_CAMPUSES: CampusScope = { orgLevel: true };

export interface TenantContext {
  tenantId: string;
  actorUserId?: string;
  campus: CampusScope;
}

/**
 * The only door to the database for modules.
 *  - withTenant: transaction-local tenant context (RLS filters every tenant table).
 *  - withUser:   user context only, lets a user list their OWN memberships across tenants.
 *  - global:     no context; tenant tables return zero rows (fail closed).
 *  - withPlatform: separate DB role, reason required, always audited.
 * Settings are transaction-local (set_config(..., true)) so pooled connections never leak context.
 */
export class Db {
  private readonly runtime: Database;
  private readonly platform?: Database;

  constructor(
    private readonly runtimePool: pg.Pool,
    private readonly platformPool?: pg.Pool,
  ) {
    this.runtime = drizzle(runtimePool);
    if (platformPool) this.platform = drizzle(platformPool);
  }

  async withTenant<T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    assertUuid(ctx.tenantId, 'tenantId');
    if (ctx.actorUserId) assertUuid(ctx.actorUserId, 'actorUserId');
    const campusId = 'campusId' in ctx.campus ? ctx.campus.campusId : '';
    if (campusId) assertUuid(campusId, 'campusId');
    const orgLevel = 'orgLevel' in ctx.campus ? 'on' : '';
    return this.runtime.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.actorUserId ?? ''}, true), set_config('app.campus_id', ${campusId}, true), set_config('app.org_level', ${orgLevel}, true)`,
      );
      return fn(tx);
    });
  }

  async withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    assertUuid(userId, 'userId');
    return this.runtime.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }

  global<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.runtime.transaction(fn);
  }

  async withPlatform<T>(
    ctx: { actor: string; reason: string; action: string; targetInstitutionId?: string },
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    if (!this.platform) throw new Error('PLATFORM_DATABASE_URL is not configured');
    if (!ctx.reason.trim()) throw new Error('platform access requires a reason');
    return this.platform.transaction(async (tx) => {
      await tx.execute(
        sql`insert into platform_audit_log (actor, action, reason, target_institution_id) values (${ctx.actor}, ${ctx.action}, ${ctx.reason}, ${ctx.targetInstitutionId ?? null})`,
      );
      return fn(tx);
    });
  }

  async ping(): Promise<void> {
    await this.runtime.execute(sql`select 1`);
  }

  private closed = false;

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.runtimePool.end();
    await this.platformPool?.end();
  }

  onModuleDestroy(): Promise<void> {
    return this.close();
  }
}

export function createDb(
  runtimeUrl: string,
  platformUrl?: string,
  ssl: 'disable' | 'require' = 'disable',
): Db {
  // require = TLS with certificate verification (managed databases present valid certificates).
  const tls = ssl === 'require' ? { rejectUnauthorized: true } : undefined;
  return new Db(
    new pg.Pool({ connectionString: runtimeUrl, max: 10, ssl: tls }),
    platformUrl ? new pg.Pool({ connectionString: platformUrl, max: 3, ssl: tls }) : undefined,
  );
}
