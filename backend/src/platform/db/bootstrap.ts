import pg from 'pg';

interface Target {
  user: string;
  password: string;
  database: string;
}

function parse(url: string): Target {
  const u = new URL(url);
  return {
    user: decodeURIComponent(u.username),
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
): Promise<void> {
  const migrator = parse(urls.migrator);
  const runtime = parse(urls.runtime);
  const platform = parse(urls.platform);
  if (new Set([migrator.database, runtime.database, platform.database]).size !== 1) {
    throw new Error('all three URLs must point at the same database');
  }
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    for (const [role, cfg] of [
      ['app_migrator', migrator],
      ['app_runtime', runtime],
      ['app_platform', platform],
    ] as const) {
      if (cfg.user !== role) throw new Error(`expected user ${role} but got ${cfg.user}`);
      const exists = await admin.query('select 1 from pg_roles where rolname = $1', [role]);
      const pw = admin.escapeLiteral(cfg.password);
      const attrs = 'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS';
      await admin.query(
        `${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE ${q(role)} ${attrs} PASSWORD ${pw}`,
      );
    }
    const db = migrator.database;
    const has = await admin.query('select 1 from pg_database where datname = $1', [db]);
    if (!has.rowCount) await admin.query(`CREATE DATABASE ${q(db)} OWNER app_migrator`);
    await admin.query(`REVOKE CONNECT ON DATABASE ${q(db)} FROM PUBLIC`);
    await admin.query(
      `GRANT CONNECT ON DATABASE ${q(db)} TO app_migrator, app_runtime, app_platform`,
    );
  } finally {
    await admin.end();
  }
  await hardenDatabase(adminUrl, migrator.database);
}

/**
 * Database-level hardening, applied idempotently by the privileged admin:
 *  - nobody (PUBLIC) can use or create objects in the public schema; only our three roles, and only
 *    the migrator may create objects, so a compromised runtime role cannot create tables or functions
 *  - a fixed search_path stops lookups being hijacked through other schemas
 *  - runtime roles get statement, lock and idle-in-transaction timeouts so a bug or attack cannot
 *    hold connections or locks indefinitely, and every role a connection ceiling
 */
async function hardenDatabase(adminUrl: string, database: string): Promise<void> {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await admin.query('GRANT USAGE ON SCHEMA public TO app_runtime, app_platform');
    await admin.query('GRANT USAGE, CREATE ON SCHEMA public TO app_migrator');
    const db = q(database);
    const set = (role: string, name: string, value: string) =>
      admin.query(
        `ALTER ROLE ${q(role)} IN DATABASE ${db} SET ${name} = ${admin.escapeLiteral(value)}`,
      );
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
