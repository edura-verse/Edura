import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap, roleOf } from '../src/platform/db/bootstrap.js';
import { runMigrations } from '../src/platform/db/migrate.js';

/**
 * Bootstrap on a managed host (Supabase), played here by a private PostgreSQL of its own: the admin
 * is NOT a superuser, owns the database, the pooler logs in as "role.projectref", and the host has
 * roles of its own that must keep working. A separate server, so the shared test roles stay as they are.
 */
let stop: () => Promise<void>;
let port: number;
const url = (user: string, password: string) =>
  `postgres://${user}:${password}@localhost:${port}/appdb`;
const REF = 'projref';

beforeAll(async () => {
  // EMBEDDED_PG may point at another build, e.g. PostgreSQL 17 to match Supabase.
  const { default: EmbeddedPostgres } = await import(
    process.env.EMBEDDED_PG ?? 'embedded-postgres'
  );
  const dir = mkdtempSync(join(tmpdir(), 'edura-managed-'));
  port = 55000 + Math.floor(Math.random() * 900);
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await server.initialise();
  await server.start();
  stop = async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  const su = new pg.Client({
    connectionString: `postgres://postgres:postgres@localhost:${port}/postgres`,
  });
  await su.connect();
  await su.query(`CREATE ROLE sbadmin LOGIN CREATEROLE CREATEDB NOSUPERUSER PASSWORD 'adminpw'`);
  await su.query(`CREATE ROLE anon NOLOGIN`);
  await su.query(`CREATE ROLE sb_internal LOGIN PASSWORD 'internalpw'`);
  await su.query('CREATE DATABASE appdb OWNER sbadmin');
  await su.end();
  const own = new pg.Client({ connectionString: url('sbadmin', 'adminpw') });
  await own.connect();
  await own.query('GRANT USAGE ON SCHEMA public TO anon');
  await own.end();
}, 120_000);
afterAll(() => stop?.());

describe('roleOf', () => {
  it('drops the pooler project suffix', () => {
    expect(roleOf('app_runtime.projref')).toBe('app_runtime');
    expect(roleOf('app_runtime')).toBe('app_runtime');
  });
});

describe('bootstrap on a managed database', () => {
  it('creates the app roles as a non-superuser admin and leaves the host alone', async () => {
    const urls = {
      migrator: url(`app_migrator.${REF}`, 'mig'),
      runtime: url(`app_runtime.${REF}`, 'run'),
      platform: url(`app_platform.${REF}`, 'plat'),
    };
    // Pooler login names ("role.ref") parse to the right roles, but this plain server has no
    // pooler, so they cannot sign in: bootstrap creates the roles, then says so plainly.
    await expect(bootstrap(url('sbadmin', 'adminpw'), urls, { managed: true })).rejects.toThrow(
      /cannot sign in after its password was set/,
    );
    const verifier = async () => {
      const c = new pg.Client({
        connectionString: `postgres://postgres:postgres@localhost:${port}/appdb`,
      });
      await c.connect();
      const r = await c.query(
        `select rolname, rolpassword from pg_authid where rolname like 'app\\_%' order by 1`,
      );
      await c.end();
      return r.rows;
    };
    const direct = {
      migrator: url('app_migrator', 'mig'),
      runtime: url('app_runtime', 'run'),
      platform: url('app_platform', 'plat'),
    };
    // Roles that already sign in keep their stored password: rewriting it would re-salt it and
    // trip Supabase's pooler cache on every boot.
    const before = await verifier();
    await bootstrap(url('sbadmin', 'adminpw'), direct, { managed: true });
    await bootstrap(url('sbadmin', 'adminpw'), direct, { managed: true });
    expect(await verifier()).toEqual(before);
    // A real change is applied, and the role signs in with the new password before bootstrap ends.
    await bootstrap(
      url('sbadmin', 'adminpw'),
      { ...direct, runtime: url('app_runtime', 'run2') },
      { managed: true },
    );
    const after = await verifier();
    expect(after.find((r) => r.rolname === 'app_runtime')).not.toEqual(
      before.find((r) => r.rolname === 'app_runtime'),
    );
    expect(after.find((r) => r.rolname === 'app_migrator')).toEqual(
      before.find((r) => r.rolname === 'app_migrator'),
    );
    await bootstrap(url('sbadmin', 'adminpw'), direct, { managed: true }); // back to 'run'

    const su = new pg.Client({
      connectionString: `postgres://postgres:postgres@localhost:${port}/appdb`,
    });
    await su.connect();
    const roles = await su.query(
      `select rolname, rolsuper, rolbypassrls, rolcreaterole, rolconnlimit from pg_roles
       where rolname like 'app\\_%' order by rolname`,
    );
    expect(roles.rows).toEqual([
      {
        rolname: 'app_migrator',
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolconnlimit: 5,
      },
      {
        rolname: 'app_platform',
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolconnlimit: 10,
      },
      {
        rolname: 'app_runtime',
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolconnlimit: 80,
      },
    ]);
    // The host's own roles still reach the database (managed mode does not revoke PUBLIC)...
    const open = await su.query(
      `select has_database_privilege('sb_internal', 'appdb', 'CONNECT') as ok`,
    );
    expect(open.rows[0].ok).toBe(true);
    // ...but the host's web API role has lost the public schema, and our roles have it.
    const schema = await su.query(
      `select has_schema_privilege('anon', 'public', 'USAGE') as anon,
              has_schema_privilege('app_runtime', 'public', 'USAGE') as rt,
              has_schema_privilege('app_migrator', 'public', 'CREATE') as mig,
              has_schema_privilege('app_runtime', 'public', 'CREATE') as rt_create`,
    );
    expect(schema.rows[0]).toEqual({ anon: false, rt: true, mig: true, rt_create: false });
    await su.end();

    // The new roles can sign in with their own passwords (no suffix here: no pooler in this test).
    const as = new pg.Client({ connectionString: url('app_runtime', 'run') });
    await as.connect();
    expect((await as.query('show search_path')).rows[0].search_path).toBe('public');
    await as.end();
  });

  it('runs every migration as a migrator that does not own the database', async () => {
    await runMigrations(url('app_migrator', 'mig'));
    const as = new pg.Client({ connectionString: url('app_migrator', 'mig') });
    await as.connect();
    const t = await as.query(
      `select count(*)::int as n from pg_tables where schemaname = 'public'`,
    );
    expect(t.rows[0].n).toBeGreaterThan(50);
    // Ids are version-7 UUIDs whatever the server version, and they sort by time.
    const ids = await as.query('select uuidv7()::text as a, uuidv7()::text as b');
    expect(ids.rows[0].a.charAt(14)).toBe('7');
    expect(ids.rows[0].a.slice(0, 13) <= ids.rows[0].b.slice(0, 13)).toBe(true);
    await as.end();
  }, 120_000);
});
