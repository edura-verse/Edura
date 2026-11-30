import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { AccessCache } from '../src/modules/identity/application/sessions.service.js';
import { ensureTemplateRole } from '../src/modules/tenancy/application/tenancy.service.js';
import { INSTITUTE_ADMIN } from '../src/platform/authz/permissions.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { addCampus } from './fixtures.js';
import { harness, uniq } from './harness.js';

// Security audit F11 (reserved-role-key-squatting): a custom role keyed 'institute_admin' made a
// campus-scoped Campus Administrator pass every check that trusts that key.
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => h?.close());

const P = { actor: 'test', action: 'test.role_keys', reason: 'fixture' };

it('a custom role cannot take a built-in key, and one that already has it passes no key check', async () => {
  const { app, db, A, call, signIn, adminA } = h;
  const north = await addCampus(db, A, `North ${uniq()}`);
  app.get(AccessCache).forgetInstitution(A.institutionId);
  const q = await call('POST', '/quotes', adminA, {
    campusId: north,
    students: [
      {
        name: 'N Kid',
        username: `nk.${uniq()}`,
        guardian: { name: 'N Parent', email: `np-${uniq()}@example.test`, phone: '0300 1234567' },
      },
    ],
  });
  expect(q.statusCode).toBe(201);
  await db.withPlatform(P, (tx) =>
    tx.execute(
      sql`update quotes set created_at = now() - interval '2 days' where institution_id = ${A.institutionId}`,
    ),
  );

  // A real Campus Administrator for Main campus only.
  const email = `ca-${uniq()}@example.test`;
  const ap = await call('POST', `/campuses/${A.campusId}/administrators`, adminA, {
    name: 'Main CA',
    email,
  });
  expect(ap.statusCode).toBe(201);
  const ca = await signIn({ email }, ap.json().tempPassword);
  const self = (await call('GET', '/auth/me', ca)).json().userId as string;

  // 1. Every built-in key is reserved at creation.
  for (const key of ['institute_admin', 'owner', 'administrator', 'campus_admin', 'teacher']) {
    const r = await call('POST', '/roles', ca, { key, name: 'Spoof', permissions: [] });
    expect(r.statusCode, key).toBe(400);
  }

  // 2. A squatted role from before the fix (inserted directly), held in Main campus.
  const squat = await db.withPlatform(P, async (tx) => {
    const r = await tx.execute<{ id: string }>(sql`
      insert into roles (institution_id, key, name) values (${A.institutionId}, 'institute_admin', 'Spoof')
      returning id`);
    const id = r.rows[0]?.id as string;
    await tx.execute(sql`
      insert into membership_roles (institution_id, membership_id, role_id, campus_id)
      select m.institution_id, m.id, ${id}, ${A.campusId} from memberships m
      where m.institution_id = ${A.institutionId} and m.user_id = ${self}`);
    return id;
  });
  app.get(AccessCache).forgetInstitution(A.institutionId);

  const me = (await call('GET', '/auth/me', ca)).json();
  expect(me.roles).not.toContain('institute_admin');
  const reminder = await call('GET', '/quotes/reminder', ca);
  expect(reminder.body).not.toContain('North');

  // The shared-records trigger trusts only Edura's own Owner / Institute Administrator role.
  const shared = db.withTenant(
    { tenantId: A.institutionId, actorUserId: self, campus: ALL_CAMPUSES },
    (tx) =>
      tx.execute(
        sql`insert into subjects (institution_id, campus_id, name) values (${A.institutionId}, null, ${`Shared ${uniq()}`})`,
      ),
  );
  await expect(shared).rejects.toMatchObject({
    cause: { constraint: 'campus_shared_owner_only' },
  });

  // 3. Migration 0044 gives the squatted role a key of its own; the real role is then created.
  const migrator = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  await migrator.connect();
  try {
    const file = new URL(
      '../../database/migrations/0044_m36_reserved_role_keys.sql',
      import.meta.url,
    );
    for (const stmt of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
      await migrator.query(stmt);
  } finally {
    await migrator.end();
  }
  const real = await ensureTemplateRole(db, A.institutionId, A.ownerUserId, INSTITUTE_ADMIN);
  expect(real).not.toBe(squat);
  const rows = await db.withPlatform(P, (tx) =>
    tx.execute<{ id: string; key: string; is_system: boolean; requires_mfa: boolean }>(
      sql`select id, key, is_system, requires_mfa from roles where id in (${real}, ${squat})`,
    ),
  );
  const byId = Object.fromEntries(rows.rows.map((r) => [r.id, r]));
  expect(byId[real]).toMatchObject({ key: 'institute_admin', is_system: true, requires_mfa: true });
  expect(byId[squat]?.key).toMatch(/^institute_admin_custom_[0-9a-f]{6}$/);
  expect(byId[squat]?.is_system).toBe(false);
}, 120_000);
