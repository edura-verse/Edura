import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/platform/db/db.js';
import { newDb, seedTenant, type Tenant } from './fixtures.js';

/**
 * Migration 0016 backfilled campuses:manage onto Owner roles as plain statements run by the
 * migrator. roles and role_permissions FORCE row-level security, and the migrator had no tenant
 * set, so the backfill silently matched nothing. 0017 redoes it per organization with the tenant set.
 */
let db: Db;
let T: Tenant;
let migrator: pg.Client;
const FIX = readFileSync(
  new URL('../../database/migrations/0017_m10_owner_backfill_fix.sql', import.meta.url),
  'utf8',
);
const runFix = async () => {
  for (const stmt of FIX.split('--> statement-breakpoint')) {
    if (stmt.trim()) await migrator.query(stmt);
  }
};
const platform = <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) =>
  db.withPlatform(
    { actor: 'test', action: 'test.read', reason: 'fixture' },
    async (tx) => (await tx.execute<T>(q)).rows,
  );
const ownerHasCampuses = async () =>
  (
    await platform<{ n: number }>(sql`
      select count(*)::int as n from role_permissions rp join roles r on r.id = rp.role_id
      where rp.institution_id = ${T.institutionId} and r.key = 'owner' and rp.permission_key = 'campuses:manage'`)
  )[0]?.n;
const teacherRoleCampus = async () =>
  (
    await platform<{ campus_id: string | null }>(sql`
      select campus_id from roles where institution_id = ${T.institutionId} and key = 'teacher'`)
  )[0]?.campus_id;

beforeAll(async () => {
  db = newDb();
  T = await seedTenant(db, 'backfill');
  migrator = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  await migrator.connect();
  // Put the organization in the state 0016 found: no campuses:manage, a template role stamped.
  await db.withPlatform({ actor: 'test', action: 'test.break', reason: 'fixture' }, async (tx) => {
    await tx.execute(
      sql`delete from role_permissions where institution_id = ${T.institutionId} and permission_key = 'campuses:manage'`,
    );
    await tx.execute(
      sql`update roles set campus_id = ${T.campusId} where institution_id = ${T.institutionId} and key = 'teacher'`,
    );
  });
  expect(await ownerHasCampuses()).toBe(0);
  expect(await teacherRoleCampus()).toBe(T.campusId);
});
afterAll(async () => {
  await migrator.end();
  await db.close();
});

describe('owner permission backfill', () => {
  it("0016's plain statements see no rows: forced RLS binds the migrator too", async () => {
    const seen = await migrator.query(`select count(*)::int as n from roles where key = 'owner'`);
    expect(seen.rows[0].n).toBe(0);
    const r =
      await migrator.query(`insert into role_permissions (institution_id, role_id, permission_key)
      select institution_id, id, 'campuses:manage' from roles where key = 'owner' on conflict do nothing`);
    expect(r.rowCount).toBe(0);
    expect(await ownerHasCampuses()).toBe(0);
  });

  it('0017 fixes every organization and can run again', async () => {
    await runFix();
    expect(await ownerHasCampuses()).toBe(1);
    expect(await teacherRoleCampus()).toBeNull();
    await runFix();
    expect(await ownerHasCampuses()).toBe(1);
  });
});
