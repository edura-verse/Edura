import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { AppError } from '../errors/app-error.js';

export type Database = NodePgDatabase;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Transactions one tenant may run at once on the shared runtime pool (of 10). Its other calls
 * wait their turn, so one tenant's slow requests can never hold every connection.
 */
export const TENANT_SLOTS = 4;
const SLOT_WAIT_MS = 10_000;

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
  private readonly slots = new Map<string, { busy: number; waiting: (() => void)[] }>();
  /** The tenants whose slot the current call chain already holds. */
  private readonly holding = new AsyncLocalStorage<Set<string>>();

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
    const run = () =>
      this.runtime.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.actorUserId ?? ''}, true), set_config('app.campus_id', ${campusId}, true), set_config('app.org_level', ${orgLevel}, true)`,
        );
        return fn(tx);
      });
    // A call made inside one of this tenant's transactions already holds a slot: waiting for
    // another one could mean waiting on itself.
    const held = this.holding.getStore();
    if (held?.has(ctx.tenantId)) return run();
    await this.slot(ctx.tenantId);
    try {
      return await this.holding.run(new Set(held).add(ctx.tenantId), run);
    } finally {
      this.free(ctx.tenantId);
    }
  }

  /** Waits for one of the tenant's slots, or gives up after SLOT_WAIT_MS. */
  private slot(tenant: string): Promise<void> {
    const t = this.slots.get(tenant) ?? { busy: 0, waiting: [] };
    this.slots.set(tenant, t);
    if (t.busy < TENANT_SLOTS) {
      t.busy++;
      return Promise.resolve();
    }
    return new Promise((ok, fail) => {
      const go = () => {
        clearTimeout(timer);
        ok();
      };
      const timer = setTimeout(() => {
        t.waiting.splice(t.waiting.indexOf(go), 1);
        fail(new AppError('SERVICE_UNAVAILABLE'));
      }, SLOT_WAIT_MS);
      t.waiting.push(go);
    });
  }

  private free(tenant: string): void {
    const t = this.slots.get(tenant);
    if (!t) return;
    const next = t.waiting.shift();
    if (next)
      next(); // the slot passes straight to the next waiting call
    else if (--t.busy === 0) this.slots.delete(tenant);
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
  max = 10,
): Db {
  // require = TLS with certificate verification (managed databases present valid certificates).
  const tls = ssl === 'require' ? { rejectUnauthorized: true } : undefined;
  return new Db(
    // Waiting longer than this for a connection fails the request instead of queueing it forever.
    new pg.Pool({
      connectionString: runtimeUrl,
      max,
      connectionTimeoutMillis: 10_000,
      ssl: tls,
    }),
    platformUrl ? new pg.Pool({ connectionString: platformUrl, max: 3, ssl: tls }) : undefined,
  );
}
