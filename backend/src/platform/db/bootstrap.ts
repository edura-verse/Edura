import pg from 'pg';

interface Target {
  /** The login name in the URL. Behind a connection pooler it is "role.projectref". */
  user: string;
  /** The PostgreSQL role itself: the login name without the pooler's project suffix. */
  role: string;
  password: string;
  database: string;
}

/** "app_runtime.abcdefgh" (pooler login) -> "app_runtime". Our role names contain no dot. */
export const roleOf = (login: string): string => login.split('.')[0] ?? login;

function parse(url: string): Target {
  const u = new URL(url);
  const user = decodeURIComponent(u.username);
  return {
    user,
    role: roleOf(user),
    password: decodeURIComponent(u.password),
    database: u.pathname.slice(1),
  };
}

const q = (s: string) => `"${s.replaceAll('"', '""')}"`;

/**
 * One-time (idempotent) setup run by a privileged admin, never by the app:
 * creates the three login roles and the database owned by the migrator.
 * app_runtime and app_platform are NOBYPASSRLS and own nothing, so RLS binds them.
 */
export async function bootstrap(
  adminUrl: string,
  urls: { migrator: string; runtime: string; platform: string },
  opts: { managed?: boolean } = {},
): Promise<void> {
  const managed = opts.managed ?? false;
  const migrator = parse(urls.migrator);
  const runtime = parse(urls.runtime);
  const platform = parse(urls.platform);
  if (new Set([migrator.database, runtime.database, platform.database]).size !== 1) {
    throw new Error('all three URLs must point at the same database');
  }
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    const changed: string[] = [];
    for (const [role, cfg, url] of [
      ['app_migrator', migrator, urls.migrator],
      ['app_runtime', runtime, urls.runtime],
      ['app_platform', platform, urls.platform],
    ] as const) {
      if (cfg.role !== role) throw new Error(`expected user ${role} but got ${cfg.user}`);
      const exists = await admin.query('select 1 from pg_roles where rolname = $1', [role]);
      // Supabase's pooler caches each login's password and rejects the first sign-in after a
      // change. Rewriting an unchanged password re-salts it and trips that on every boot, so a
      // role that can already sign in with its password is left alone.
      if (exists.rowCount && managed && (await canLogin(url))) continue;
      changed.push(url);
      const pw = admin.escapeLiteral(cfg.password);
      const attrs = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS';
      // A managed host's admin may create roles with these attributes but may not restate them on
      // an existing role, so there a rerun only refreshes the password. The check below still
      // fails the run if a role ever has more power than it should.
      const change = exists.rowCount && managed ? 'PASSWORD' : `${attrs} PASSWORD`;
      await admin.query(`${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE ${q(role)} ${change} ${pw}`);
    }
    const powers = await admin.query(
      `select rolname from pg_roles where rolname = any($1)
         and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or not rolcanlogin)`,
      [['app_migrator', 'app_runtime', 'app_platform']],
    );
    if (powers.rowCount) {
      throw new Error(
        `role attributes are wrong for: ${powers.rows.map((r) => r.rolname).join(', ')}`,
      );
    }
    const db = migrator.database;
    const has = await admin.query('select 1 from pg_database where datname = $1', [db]);
    if (!has.rowCount) await admin.query(`CREATE DATABASE ${q(db)} OWNER app_migrator`);
    // Managed hosts (Supabase) run their own roles on this database: they connect through PUBLIC,
    // so it stays open. Our roles are still the only ones that own or write anything of ours.
    if (!managed) await admin.query(`REVOKE CONNECT ON DATABASE ${q(db)} FROM PUBLIC`);
    if (managed) {
      // The migration runner creates its own history schema, which needs CREATE on the database.
      // Elsewhere the migrator owns the database, so it already has it.
      await admin.query(`GRANT CREATE ON DATABASE ${q(db)} TO app_migrator`);
      const ok = await admin.query('select has_database_privilege($1, $2, $3) as ok', [
        'app_migrator',
        db,
        'CREATE',
      ]);
      if (!ok.rows[0]?.ok) {
        throw new Error(`the admin could not give app_migrator CREATE on database ${db}`);
      }
    }
    await admin.query(
      `GRANT CONNECT ON DATABASE ${q(db)} TO app_migrator, app_runtime, app_platform`,
    );
    // After a real change, sign in until the pooler has the new password, so migrations and the
    // API never meet the stale one.
    if (managed) for (const url of changed) await waitForLogin(url);
  } finally {
    await admin.end();
  }
  await hardenDatabase(adminUrl, migrator.database, managed);
}

async function canLogin(url: string): Promise<boolean> {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
  try {
    await c.connect();
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}

async function waitForLogin(url: string, tries = 6): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await canLogin(url)) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${parse(url).user} cannot sign in after its password was set`);
}

/**
 * Database-level hardening, applied idempotently by the privileged admin:
 *  - nobody (PUBLIC) can use or create objects in the public schema; only our three roles, and only
 *    the migrator may create objects, so a compromised runtime role cannot create tables or functions
 *  - a fixed search_path stops lookups being hijacked through other schemas
 *  - runtime roles get statement, lock and idle-in-transaction timeouts so a bug or attack cannot
 *    hold connections or locks indefinitely, and every role a connection ceiling
 */
async function hardenDatabase(adminUrl: string, database: string, managed: boolean): Promise<void> {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    // uuidv7() is built in from PostgreSQL 18; every table's id defaults to it. Older servers
    // (Supabase runs 17) get the same function in SQL: a millisecond timestamp, then random bits.
    const v = await admin.query<{ n: number }>(
      "select current_setting('server_version_num')::int as n",
    );
    if ((v.rows[0]?.n ?? 0) < 180000) {
      await admin.query(`CREATE OR REPLACE FUNCTION public.uuidv7() RETURNS uuid
        LANGUAGE sql VOLATILE PARALLEL SAFE AS $$
          SELECT encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
            placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
            from 1 for 6), 52, 1), 53, 1), 'hex')::uuid
        $$`);
      await admin.query('REVOKE ALL ON FUNCTION public.uuidv7() FROM PUBLIC');
      await admin.query(
        'GRANT EXECUTE ON FUNCTION public.uuidv7() TO app_migrator, app_runtime, app_platform',
      );
    }
    await admin.query('GRANT USAGE ON SCHEMA public TO app_runtime, app_platform');
    await admin.query('GRANT USAGE, CREATE ON SCHEMA public TO app_migrator');
    const db = q(database);
    const set = (role: string, name: string, value: string) =>
      admin.query(
        `ALTER ROLE ${q(role)} IN DATABASE ${db} SET ${name} = ${admin.escapeLiteral(value)}`,
      );
    if (managed) await closeApiRoles(admin);
    for (const role of ['app_runtime', 'app_platform', 'app_migrator']) {
      await set(role, 'search_path', 'public');
      await set(role, 'lock_timeout', role === 'app_migrator' ? '30s' : '5s');
    }
    for (const role of ['app_runtime', 'app_platform']) {
      await set(role, 'statement_timeout', '15s');
      await set(role, 'idle_in_transaction_session_timeout', '30s');
    }
    // Connection ceilings below PostgreSQL's default max_connections (100): a connection leak or
    // flood through the app can never take the slots an administrator needs to step in.
    for (const [role, limit] of [
      ['app_runtime', 80],
      ['app_platform', 10],
      ['app_migrator', 5],
    ] as const) {
      await admin.query(`ALTER ROLE ${q(role)} CONNECTION LIMIT ${limit}`);
    }
  } finally {
    await admin.end();
  }
}

/**
 * Supabase puts its public web API (anon, authenticated, service_role) in front of the public
 * schema. We never use it: the app talks to the database directly as its own roles. Taking the
 * schema away from those roles keeps our tables out of that API even if it is switched on.
 */
async function closeApiRoles(admin: pg.Client): Promise<void> {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const has = await admin.query('select 1 from pg_roles where rolname = $1', [role]);
    if (!has.rowCount) continue;
    try {
      await admin.query(`REVOKE ALL ON SCHEMA public FROM ${q(role)}`);
    } catch (e) {
      // Loud, not fatal: the API stays closed in project settings too (see infra-architecture.md).
      console.warn(`could not close the public schema to ${role}: ${(e as Error).message}`);
    }
  }
}
