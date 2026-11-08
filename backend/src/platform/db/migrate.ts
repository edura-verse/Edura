import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { bootstrap } from './bootstrap.js';

const migrationsFolder = fileURLToPath(new URL('../../../../database/migrations', import.meta.url));

/** Runs as app_migrator (table owner). Never called at API start-up. */
export async function runMigrations(migratorUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: migratorUrl, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const need = (k: string) =>
    env[k] ??
    (() => {
      throw new Error(`${k} is required`);
    })();
  const cmd = process.argv[2] ?? 'migrate';
  if (cmd === 'bootstrap') {
    await bootstrap(
      need('ADMIN_DATABASE_URL'),
      {
        migrator: need('MIGRATOR_DATABASE_URL'),
        runtime: need('DATABASE_URL'),
        platform: need('PLATFORM_DATABASE_URL'),
      },
      { managed: env.MANAGED_DATABASE === 'true' },
    );
    console.log('bootstrap done');
  } else {
    await runMigrations(need('MIGRATOR_DATABASE_URL'));
    console.log('migrations applied');
  }
}
