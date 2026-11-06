import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { bootstrap } from './bootstrap.js';
import { runMigrations } from './migrate.js';

/**
 * Local development database without Docker: embedded PostgreSQL 18 with data kept in ./.pgdata.
 * Creates the roles, applies migrations, then keeps running until Ctrl+C. Local use only.
 */
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};
if (process.env.NODE_ENV === 'production') throw new Error('dev-db is for local development only');

const urls = {
  migrator: need('MIGRATOR_DATABASE_URL'),
  runtime: need('DATABASE_URL'),
  platform: need('PLATFORM_DATABASE_URL'),
};
const port = Number(new URL(urls.runtime).port || 5432);
const dir =
  process.env.EDURA_PGDATA ?? fileURLToPath(new URL('../../../../.pgdata', import.meta.url));

const server = new EmbeddedPostgres({
  databaseDir: dir,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: true,
  onLog: () => {},
  onError: () => {},
});
if (!existsSync(`${dir}/PG_VERSION`)) await server.initialise();
await server.start();
await bootstrap(`postgres://postgres:postgres@localhost:${port}/postgres`, urls);
await runMigrations(urls.migrator);
console.log(`PostgreSQL 18 ready on localhost:${port} (data: ${dir}). Press Ctrl+C to stop.`);

const stop = async () => {
  await server.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
