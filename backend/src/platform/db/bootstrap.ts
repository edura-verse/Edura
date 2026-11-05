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
}
