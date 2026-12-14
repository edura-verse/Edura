import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addCampus } from './fixtures.js';
import { harness } from './harness.js';

// Migration 0059 (payroll). Its data steps run PER INSTITUTION with the tenant set, because row-level
// security is FORCED on these tables: a plain INSERT ... SELECT run by the migrator sees nothing and
// silently inserts nothing (the trap behind 0011 / 0017). So the test first PROVES the trap, then
// runs the real block.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let mig: pg.Client;
const file = readFileSync(
  new URL('../../database/migrations/0062_os4_payroll.sql', import.meta.url),
  'utf8',
);
/** A DO block of the migration, found by its dollar-quote tag. */
const block = (tag: string): string => {
  const open = `DO $${tag}$`;
  const close = `$${tag}$;`;
  const from = file.indexOf(open);
  const to = file.indexOf(close, from);
  if (from < 0 || to < 0) throw new Error(`block ${tag} not found`);
  return file.slice(from, to + close.length);
};
const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };

beforeAll(async () => {
  h = await harness();
  mig = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  await mig.connect();
}, 120_000);
afterAll(async () => {
  await mig?.end();
  await h?.close();
});

describe('the staff profile salary becomes the first salary profile', () => {
  it('a plain INSERT as the migrator inserts nothing (the RLS trap); the real block per institution does', async () => {
    const t1 = await h.teacher(h.adminA);
    const t2 = await h.teacher(h.adminA);
    const south = await addCampus(h.db, h.A, 'South Migration');
    // Teacher 2's staff role belongs to the South campus; teacher 1's to Main.
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${south}::uuid where membership_id = (select id from memberships where user_id = ${t2.userId} and institution_id = ${h.A.institutionId})`,
      ),
    );
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`update staff_profiles set salary_minor = 123400 where user_id = ${t1.userId} and institution_id = ${h.A.institutionId}`,
      ),
    );
    const count = () =>
      h.db.withPlatform(P, (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from staff_salary_profiles where institution_id = ${h.A.institutionId}`,
        ),
      );
    expect((await count()).rows[0]?.n).toBe(0);

    // 1. Break the state first: the same INSERT without the per-institution tenant loop.
    const real = block('prof');
    const start = real.indexOf('INSERT INTO staff_salary_profiles');
    const end = real.indexOf(');\n  END LOOP');
    const naive = real.slice(start, end + 1).replace('WHERE sp.institution_id = i.id AND', 'WHERE');
    expect(naive).toContain('FROM staff_profiles sp');
    expect(naive).not.toContain('i.id');
    const attempt = await mig.query(naive);
    expect(attempt.rowCount).toBe(0); // row-level security hid every staff profile: nothing migrated

    // 2. The real block loops the institutions and sets the tenant.
    await mig.query(real);
    const rows = await h.db.withPlatform(P, (tx) =>
      tx.execute<{
        user_id: string;
        campus_id: string;
        basic_minor: number;
        structure_id: string | null;
        note: string;
        effective_from: string;
      }>(
        sql`select user_id, campus_id, basic_minor, structure_id, note, effective_from::text from staff_salary_profiles where institution_id = ${h.A.institutionId} order by basic_minor`,
      ),
    );
    const by = Object.fromEntries(rows.rows.map((r) => [r.user_id, r]));
    expect(by[t1.userId]).toMatchObject({
      basic_minor: 123400,
      campus_id: h.A.campusId,
      structure_id: null,
      note: 'Carried over from the staff profile',
    });
    expect(by[t2.userId]).toMatchObject({ basic_minor: 100000, campus_id: south });
    expect(by[t1.userId]?.effective_from).toBe(new Date().toISOString().slice(0, 10));
    // Anyone with no salary on file (the owner) gets none.
    expect(by[h.A.ownerUserId]).toBeUndefined();

    // 3. Running it again changes nothing.
    await mig.query(real);
    expect((await count()).rows[0]?.n).toBe(rows.rows.length);
  });
});

describe('the new permissions reach existing roles, per institution', () => {
  it('Owner and Institute Administrator get all three, Accountant read and manage, nobody else', async () => {
    await mig.query('begin');
    try {
      const org = await mig.query(
        `insert into organizations (name) values ('Payroll Perm Test') returning id`,
      );
      const inst = await mig.query(
        `insert into institutions (slug, legal_name, type, status, organization_id)
         values ('payperm-' || substr(md5(random()::text), 1, 8), 'Payroll Perm Test', 'school', 'active', $1) returning id`,
        [org.rows[0].id],
      );
      const id = inst.rows[0].id as string;
      await mig.query(`select set_config('app.tenant_id', $1, true)`, [id]);
      for (const key of [
        'owner',
        'institute_admin',
        'administrator',
        'campus_admin',
        'accountant',
        'principal',
        'teacher',
      ])
        await mig.query(`insert into roles (institution_id, key, name) values ($1, $2, $2)`, [
          id,
          key,
        ]);
      await mig.query(block('perm'));
      await mig.query(`select set_config('app.tenant_id', $1, true)`, [id]);
      const { rows } = await mig.query(
        `select r.key, array_agg(p.permission_key order by p.permission_key) as perms
         from roles r join role_permissions p on p.role_id = r.id and p.institution_id = r.institution_id
         where r.institution_id = $1 group by r.key order by r.key`,
        [id],
      );
      const all = ['payroll:approve', 'payroll:manage', 'payroll:read'];
      expect(rows).toEqual([
        { key: 'accountant', perms: ['payroll:manage', 'payroll:read'] },
        { key: 'institute_admin', perms: all },
        { key: 'owner', perms: all },
      ]);
    } finally {
      await mig.query('rollback');
    }
  });

  it('the plan feature is on Standard and Enterprise, not Basic', async () => {
    const r = await h.db.global(async (tx) =>
      tx.execute<{ key: string; has: boolean }>(
        sql`select key, 'payroll' = any(features) as has from plans order by key`,
      ),
    );
    expect(Object.fromEntries(r.rows.map((x) => [x.key, x.has]))).toMatchObject({
      basic: false,
      enterprise: true,
      standard: true,
    });
  });
});
