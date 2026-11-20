import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { bootstrap } from '../src/platform/db/bootstrap.js';
import { runMigrations } from '../src/platform/db/migrate.js';

const DB = 'edura_test';
let stop: (() => Promise<void>) | undefined;

/**
 * Integration tests run against real PostgreSQL 18 as the real runtime role.
 *  - CI: set TEST_ADMIN_DATABASE_URL to a postgres:18 service container.
 *  - Local: no Docker daemon needed; an embedded PostgreSQL 18 is started.
 */
export default async function setup(): Promise<() => Promise<void>> {
  let adminUrl = process.env.TEST_ADMIN_DATABASE_URL;
  if (!adminUrl) {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const dir = mkdtempSync(join(tmpdir(), 'edura-pg-'));
    const port = 54000 + Math.floor(Math.random() * 900);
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
    adminUrl = `postgres://postgres:postgres@localhost:${port}/postgres`;
    stop = async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    };
  }

  const base = new URL(adminUrl);
  const url = (user: string) =>
    `postgres://${user}:${user}_test@${base.hostname}:${base.port || 5432}/${DB}`;

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await admin.end();

  await bootstrap(adminUrl, {
    migrator: url('app_migrator'),
    runtime: url('app_runtime'),
    platform: url('app_platform'),
  });
  await runMigrations(url('app_migrator'));

  process.env.TEST_DATABASE_URL = url('app_runtime');
  process.env.TEST_PLATFORM_DATABASE_URL = url('app_platform');
  process.env.TEST_MIGRATOR_DATABASE_URL = url('app_migrator');

  return async () => {
    await stop?.();
  };
}
