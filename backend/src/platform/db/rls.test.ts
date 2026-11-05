import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  errText,
  failsWith,
  newDb,
  seedTenant,
  type Tenant,
} from '../../../test/fixtures.js';
import { institutions, memberships } from '../../modules/tenancy/infrastructure/schema.js';
import { recordAudit } from '../audit/audit.js';
import { rolePermissions, roles } from '../authz/schema.js';
import type { Db } from './db.js';

/**
 * Every table that has an `institution_id` column is tenant-owned. Adding one means adding it
 * here AND getting RLS + the generic isolation checks below. The inventory test enforces this.
 */
const TENANT_TABLES = ['audit_log', 'membership_roles', 'memberships', 'role_permissions', 'roles'];

let db: Db;
let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  db = newDb();
  A = await seedTenant(db, 'alpha');
  B = await seedTenant(db, 'beta');
});
afterAll(() => db.close());

const ctx = (t: Tenant) => ({ tenantId: t.institutionId, actorUserId: t.ownerUserId });
const rows = (r: { rows: unknown[] }) => r.rows.length;

describe('table inventory (fails CI when a tenant table lacks RLS or coverage)', () => {
  it('every table with institution_id has RLS enabled, FORCED, a policy, and is covered here', async () => {
    const r = await db.global((tx) =>
      tx.execute<{ name: string; rls: boolean; forced: boolean; policies: number }>(sql`
        select c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
               (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and exists (select 1 from information_schema.columns col
                      where col.table_schema = 'public' and col.table_name = c.relname and col.column_name = 'institution_id')
        order by 1`),
    );
    expect(r.rows.map((x) => x.name)).toEqual([...TENANT_TABLES].sort());
    for (const t of r.rows) {
      expect(t.rls, `${t.name} RLS enabled`).toBe(true);
      expect(t.forced, `${t.name} RLS forced`).toBe(true);
      expect(t.policies, `${t.name} has policies`).toBeGreaterThan(0);
    }
  });
});

describe.each(TENANT_TABLES)('cross-tenant isolation: %s', (table) => {
  const t = sql.raw(`"${table}"`);

  it('no tenant context => zero rows (fail closed)', async () => {
    const r = await db.global((tx) => tx.execute(sql`select 1 from ${t}`));
    expect(rows(r)).toBe(0);
  });

  it("tenant A sees none of B's rows, and sees its own", async () => {
    const other = await db.withTenant(ctx(A), (tx) =>
      tx.execute(sql`select 1 from ${t} where institution_id = ${B.institutionId}`),
    );
    expect(rows(other)).toBe(0);
    const own = await db.withTenant(ctx(A), (tx) =>
      tx.execute(sql`select 1 from ${t} where institution_id = ${A.institutionId}`),
    );
    expect(rows(own)).toBeGreaterThan(0);
  });

  it("tenant A cannot update or delete B's rows", async () => {
    await db
      .withTenant(ctx(A), async (tx) => {
        const del = await tx.execute(
          sql`delete from ${t} where institution_id = ${B.institutionId}`,
        );
        expect(del.rowCount).toBe(0);
        // audit_log is append-only: UPDATE is not even granted, so only probe tables that allow it.
        if (table !== 'audit_log') {
          const upd = await tx.execute(
            sql`update ${t} set institution_id = institution_id where institution_id = ${B.institutionId}`,
          );
          expect(upd.rowCount).toBe(0);
        }
      })
      .catch((e) => {
        // audit_log DELETE is revoked entirely => permission denied is also a valid refusal
        expect(errText(e)).toMatch(/permission denied/);
      });
    const still = await db.withTenant(ctx(B), (tx) => tx.execute(sql`select 1 from ${t}`));
    expect(rows(still)).toBeGreaterThan(0);
  });
});

describe('write-side tenant checks', () => {
  it('tenant A cannot insert a row for tenant B (WITH CHECK)', async () => {
    await failsWith(
      db.withTenant(ctx(A), (tx) =>
        tx.insert(roles).values({ institutionId: B.institutionId, key: 'evil', name: 'evil' }),
      ),
      /row-level security/,
    );
  });

  it("composite FK stops A's rows pointing at B's role even when inserted as A", async () => {
    await addMember(db, B, 'bmember', []); // creates a non-owner role in B with no permissions
    const bRole = await db.withTenant(ctx(B), async (tx) =>
      (await tx.select().from(roles)).find((r) => !r.isSystem),
    );
    await failsWith(
      db.withTenant(ctx(A), (tx) =>
        tx.insert(rolePermissions).values({
          institutionId: A.institutionId,
          roleId: (bRole as { id: string }).id, // B's role, A's institution_id
          permissionKey: 'roles:read',
        }),
      ),
      /foreign key|row-level security/,
    );
  });

  it('audit_log is append-only for the runtime role', async () => {
    await db.withTenant(ctx(A), (tx) =>
      recordAudit(tx, { institutionId: A.institutionId, action: 'test.event' }),
    );
    await failsWith(
      db.withTenant(ctx(A), (tx) => tx.execute(sql`update audit_log set action = 'tampered'`)),
      /permission denied/,
    );
    await failsWith(
      db.withTenant(ctx(A), (tx) => tx.execute(sql`delete from audit_log`)),
      /permission denied/,
    );
  });

  it('runtime role cannot create or alter institutions', async () => {
    await failsWith(
      db.global((tx) =>
        tx.insert(institutions).values({ slug: `x-${Date.now()}`, legalName: 'nope' }),
      ),
      /permission denied/,
    );
  });
});

describe('own memberships and context hygiene', () => {
  it('a user sees only their own memberships without a tenant context', async () => {
    const mine = await db.withUser(A.ownerUserId, (tx) => tx.select().from(memberships));
    expect(mine.map((m) => m.userId)).toEqual([A.ownerUserId]);
  });

  it('tenant context never leaks across pooled connections', async () => {
    const one = newDb(1); // a single connection is reused for every call
    try {
      const inTenant = await one.withTenant(ctx(A), (tx) => tx.select().from(roles));
      expect(inTenant.length).toBeGreaterThan(0);
      const after = await one.global((tx) => tx.select().from(roles));
      expect(after).toHaveLength(0);
    } finally {
      await one.close();
    }
  });

  it('rejects a non-UUID tenant id before touching the database', async () => {
    await failsWith(
      db.withTenant({ tenantId: "x'; drop table roles;--" }, async () => 1),
      /UUID/,
    );
  });
});

describe('platform access', () => {
  it('requires a reason and writes an audit row', async () => {
    await failsWith(
      db.withPlatform({ actor: 't', action: 'x', reason: '  ' }, async () => 1),
      /reason/,
    );
    const pool = new pg.Pool({ connectionString: process.env.TEST_PLATFORM_DATABASE_URL });
    try {
      const r = await pool.query(
        `select count(*)::int as n from platform_audit_log where target_institution_id = $1`,
        [A.institutionId],
      );
      expect(r.rows[0].n).toBeGreaterThan(0);
    } finally {
      await pool.end();
    }
  });
});
