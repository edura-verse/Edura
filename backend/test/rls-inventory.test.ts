import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Generic guard for every tenant table, present and future: anything with an `institution_id`
 * column must have FORCED row-level security and the tenant policy, and anything with a
 * `campus_id` column must be narrowed by a RESTRICTIVE campus policy. Adding a table without
 * calling enable_tenant_rls / enable_campus_rls in its migration fails here.
 */
let client: pg.Client;

// Tables with a campus_id column that are deliberately not narrowed by the generic campus policy:
//  - audit_log: has its own campus rules (migration 0013).
//  - membership_roles: campus_id says where a role APPLIES, not which campus owns the row; it is an
//    organization-level table (spec §3.2 "org only").
const NOT_CAMPUS_NARROWED = new Set(['audit_log', 'membership_roles']);

beforeAll(async () => {
  client = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  await client.connect();
});
afterAll(async () => {
  await client.end();
});

const tablesWith = async (column: string) =>
  (
    await client.query<{ t: string }>(
      `select c.table_name as t from information_schema.columns c
       join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
       where c.table_schema = 'public' and c.column_name = $1 and tb.table_type = 'BASE TABLE'
       order by 1`,
      [column],
    )
  ).rows.map((r) => r.t);

describe('row-level security inventory', () => {
  it('finds the tenant tables (guards against the query silently matching nothing)', async () => {
    expect((await tablesWith('institution_id')).length).toBeGreaterThan(40);
  });

  it('every table with institution_id has forced RLS and a tenant_isolation policy', async () => {
    const bad: string[] = [];
    for (const t of await tablesWith('institution_id')) {
      const { rows } = await client.query<{ rls: boolean; forced: boolean; pol: string[] }>(
        `select c.relrowsecurity as rls, c.relforcerowsecurity as forced,
                coalesce(array(select polname::text from pg_policy p where p.polrelid = c.oid), '{}') as pol
         from pg_class c where c.oid = ('public.' || quote_ident($1))::regclass`,
        [t],
      );
      const r = rows[0];
      // Organization-owned tables (head office, franchise) carry an institution_id for the member
      // institute, but only the organization's Super Admin may touch them: `org_super_admin`
      // takes the place of `tenant_isolation`, which would also open them to the institute itself.
      const ok = r?.pol.includes('tenant_isolation') || r?.pol.includes('org_super_admin');
      if (!r?.rls || !r.forced || !ok) bad.push(t);
    }
    expect(bad, 'tenant tables without forced RLS + tenant_isolation').toEqual([]);
  });

  it('every table with campus_id is narrowed by a restrictive campus policy', async () => {
    const bad: string[] = [];
    for (const t of await tablesWith('campus_id')) {
      if (NOT_CAMPUS_NARROWED.has(t)) continue;
      const { rows } = await client.query<{ n: number }>(
        `select count(*)::int as n from pg_policy p
         where p.polrelid = ('public.' || quote_ident($1))::regclass and not p.polpermissive`,
        [t],
      );
      if (!rows[0]?.n) bad.push(t);
    }
    expect(bad, 'campus tables without a RESTRICTIVE policy').toEqual([]);
  });
});
