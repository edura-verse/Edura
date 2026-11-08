import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { newDb } from '../../../test/fixtures.js';
import { ALL_CAMPUSES, type Db } from './db.js';

const runtime = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
const migrator = new pg.Pool({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
const db = newDb(1);
afterAll(async () => {
  await runtime.end();
  await migrator.end();
  await db.close();
});

describe('database hardening', () => {
  it('the runtime role cannot create objects, and PUBLIC has no schema access', async () => {
    await expect(runtime.query('create table evil (id int)')).rejects.toThrow(/permission denied/);
    await expect(
      runtime.query('create function evil() returns int language sql as $$ select 1 $$'),
    ).rejects.toThrow(/permission denied/);
    const r = await runtime.query(
      `select has_schema_privilege('app_runtime','public','CREATE') as runtime_create,
              has_schema_privilege('app_migrator','public','CREATE') as migrator_create,
              (select count(*)::int from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
                 where n.nspname = 'public' and a.grantee = 0) as public_grants`,
    );
    expect(r.rows[0]).toEqual({ runtime_create: false, migrator_create: true, public_grants: 0 });
  });

  it('the runtime role cannot truncate, drop, or read the platform audit log', async () => {
    await expect(runtime.query('truncate users cascade')).rejects.toThrow(/permission denied/);
    await expect(runtime.query('drop table users cascade')).rejects.toThrow(
      /must be owner|permission denied/,
    );
    await expect(runtime.query('select * from platform_audit_log')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('runtime sessions have timeouts and a fixed search_path', async () => {
    const r = await runtime.query(
      `select current_setting('statement_timeout') as st,
              current_setting('lock_timeout') as lt,
              current_setting('idle_in_transaction_session_timeout') as it,
              current_setting('search_path') as sp`,
    );
    expect(r.rows[0]).toEqual({ st: '15s', lt: '5s', it: '30s', sp: 'public' });
  });

  it('every application role has a connection ceiling that leaves room for an administrator', async () => {
    const r = await runtime.query(
      `select rolname, rolconnlimit from pg_roles
       where rolname in ('app_runtime', 'app_platform', 'app_migrator') order by rolname`,
    );
    expect(r.rows).toEqual([
      { rolname: 'app_migrator', rolconnlimit: 5 },
      { rolname: 'app_platform', rolconnlimit: 10 },
      { rolname: 'app_runtime', rolconnlimit: 80 },
    ]);
  });

  it('a runaway statement is cancelled by the statement timeout', async () => {
    const c = await runtime.connect();
    try {
      await c.query("set statement_timeout = '200ms'"); // same mechanism, short fuse for the test
      await expect(c.query('select pg_sleep(5)')).rejects.toThrow(/statement timeout/);
    } finally {
      c.release();
    }
  });

  it('only the migrator owns tables', async () => {
    const r = await migrator.query(
      `select count(*)::int as n from pg_tables where schemaname = 'public' and tableowner <> 'app_migrator'`,
    );
    expect(r.rows[0].n).toBe(0);
  });

  it('withTenant sets the campus settings for the transaction only', async () => {
    const tenantId = '00000000-0000-7000-8000-000000000001';
    const campusId = '00000000-0000-7000-8000-000000000002';
    const read = (campus: Parameters<Db['withTenant']>[0]['campus']) =>
      db.withTenant({ tenantId, campus }, async (tx) => {
        const r = await tx.execute<{ c: string; o: string }>(
          sql`select current_setting('app.campus_id', true) as c, current_setting('app.org_level', true) as o`,
        );
        return r.rows[0];
      });
    expect(await read({ campusId })).toEqual({ c: campusId, o: '' });
    expect(await read(ALL_CAMPUSES)).toEqual({ c: '', o: 'on' });
    await expect(read({ campusId: 'not-a-uuid' })).rejects.toThrow(/campusId must be a UUID/);
  });
});
