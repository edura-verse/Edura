import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// Counts real argon2 hashes (and how many run at once) across the app.
const k = vi.hoisted(() => ({ hashes: 0, inflight: 0, peak: 0 }));
vi.mock('@node-rs/argon2', async (orig) => {
  const m = (await orig()) as typeof import('@node-rs/argon2');
  return {
    ...m,
    hash: async (...args: Parameters<typeof m.hash>) => {
      k.hashes++;
      k.inflight++;
      k.peak = Math.max(k.peak, k.inflight);
      try {
        return await m.hash(...args);
      } finally {
        k.inflight--;
      }
    },
  };
});

import { addMember, PASSWORD, seedTenant } from './fixtures.js';
import { harness, uniq } from './harness.js';

// Regression tests for the people audit findings (F1, F2, F6, F13).
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const plat = <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) =>
  h.db.withPlatform({ actor: 'test', action: 'test', reason: 'fixture' }, (tx) => tx.execute<T>(q));
const membershipOf = async (userId: string) =>
  (
    await plat<{ id: string }>(
      sql`select id from memberships where user_id = ${userId} and institution_id = ${h.A.institutionId}`,
    )
  ).rows[0]?.id as string;
const roleId = async (institutionId: string, key: string) =>
  (
    await plat<{ id: string }>(
      sql`select id from roles where institution_id = ${institutionId} and key = ${key}`,
    )
  ).rows[0]?.id as string;
const kids = (tag: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    name: `Kid ${tag} ${i}`,
    username: `a.${tag}.${i}`,
    guardian: { name: 'Parent Name', email: `a${tag}g${i}@example.test`, phone: '0300 1234567' },
  }));

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
}, 120_000);
afterAll(async () => {
  await h.close();
});

it('F1: a Super Admin promoted from staff cannot be reset or archived, whatever the row order', async () => {
  const victim = await h.teacher(h.adminA);
  await h.ok(h.call('POST', '/org/super-admins', h.adminA, { userId: victim.userId }), 204);
  const vm = await membershipOf(victim.userId);
  const clerk = await addMember(h.db, h.A, 'clerk', ['people:read', 'people:manage']);
  const cc = (await h.login({ email: clerk.email, password: PASSWORD })).cookie;
  // Ordinary statistics (what autovacuum leaves) make the planner return the teacher row first.
  const mig = new pg.Client({ connectionString: process.env.TEST_MIGRATOR_DATABASE_URL });
  await mig.connect();
  await mig.query('analyze memberships; analyze membership_roles; analyze roles');
  await mig.end();

  expect((await h.call('POST', `/people/${vm}/reset-password`, cc, {})).statusCode).toBe(403);
  expect((await h.call('POST', `/people/staff/${victim.userId}/archive`, cc, {})).statusCode).toBe(
    403,
  );
  const st = await plat<{ status: string }>(sql`select status from memberships where id = ${vm}`);
  expect(st.rows[0]?.status).toBe('active');
  // Owners still manage Owners: dropping the old Teacher role from the Super Admin works.
  const teacherRole = await roleId(h.A.institutionId, 'teacher');
  await h.ok(h.call('DELETE', `/members/${victim.userId}/roles/${teacherRole}`, h.adminA), 204);
});

it('F2: no one can reset, suspend, demote or archive someone holding permissions they lack', async () => {
  const caEmail = `ca-${uniq()}@example.test`;
  const ap = await h.ok<{ tempPassword: string }>(
    h.call('POST', `/campuses/${h.A.campusId}/administrators`, h.adminA, {
      name: 'Campus Admin',
      email: caEmail,
    }),
    201,
  );
  const ca = await h.signIn({ email: caEmail }, ap.tempPassword);
  const ia = await h.ok<{ userId: string }>(
    h.call('POST', `/org/institutes/${h.A.institutionId}/admins`, h.adminA, {
      name: 'IA One',
      email: `ia-${uniq()}@example.test`,
    }),
    201,
  );
  const iaRole = await roleId(h.A.institutionId, 'institute_admin');
  const iam = await membershipOf(ia.userId);

  for (const [m, url, body] of [
    ['POST', `/people/${iam}/reset-password`, {}],
    ['POST', `/people/staff/${ia.userId}/archive`, {}],
    ['PATCH', `/members/${ia.userId}/status`, { status: 'suspended' }],
    ['DELETE', `/members/${ia.userId}/roles/${iaRole}`, undefined],
    ['GET', `/members/${ia.userId}/logins`, undefined],
  ] as const)
    expect((await h.call(m, url, ca, body)).statusCode, `${m} ${url}`).toBe(403);
  const bulk = await h.ok<{ done: number }>(
    h.call('POST', '/student-tools/bulk', ca, {
      kind: 'staff',
      action: 'archive',
      userIds: [ia.userId],
    }),
  );
  expect(bulk.done).toBe(0);

  // A members:manage-only member cannot suspend them either.
  const mm = await addMember(h.db, h.A, 'mm', ['members:read', 'members:manage']);
  const mc = (await h.login({ email: mm.email, password: PASSWORD })).cookie;
  expect(
    (await h.call('PATCH', `/members/${ia.userId}/status`, mc, { status: 'suspended' })).statusCode,
  ).toBe(403);
  const st = await plat<{ status: string }>(sql`select status from memberships where id = ${iam}`);
  expect(st.rows[0]?.status).toBe('active');

  // Still allowed: the campus admin resets a student; the Owner resets the Institute Administrator.
  const kid = await h.student(h.adminA);
  const km = await membershipOf(kid.userId);
  await h.ok(h.call('POST', `/people/${km}/reset-password`, ca, {}));
  await h.ok(h.call('POST', `/people/${iam}/reset-password`, h.adminA, {}));
});

it('F6: an import at the plan cap hashes nothing, imports use no argon2, and adding staff never hashes more than 2 at once', async () => {
  const C = await seedTenant(h.db, 'cap', { plan: 'basic' });
  const c = (await h.login({ email: C.ownerEmail, password: PASSWORD })).cookie;
  await plat(sql`
    with u as (insert into users (display_name) select 'Filler ' || g from generate_series(1, 180) g returning id),
    m as (insert into memberships (institution_id, user_id, status) select ${C.institutionId}, id, 'active' from u returning id)
    insert into membership_roles (institution_id, membership_id, role_id)
    select ${C.institutionId}, m.id, r.id from m join roles r on r.institution_id = ${C.institutionId} and r.key = 'student'`);
  k.hashes = 0;
  const r = await h.ok<{ created: unknown[]; errors: { message: string }[] }>(
    h.call('POST', '/student-tools/import/students', c, {
      campusId: C.campusId,
      dryRun: false,
      rows: kids(uniq(), 10),
    }),
  );
  expect(r.created).toHaveLength(0);
  expect(r.errors.map((e) => e.message)).toEqual(Array(10).fill('PLAN_STUDENT_LIMIT'));
  expect(k.hashes).toBe(0);

  // Imports make students and parents with the keyed temporary hash: no argon2 at all (spec 2026-12-15 §3).
  k.hashes = 0;
  const res = await Promise.all(
    [0, 1, 2].map(() =>
      h.call('POST', '/student-tools/import/students', h.adminA, {
        campusId: h.A.campusId,
        dryRun: false,
        rows: kids(uniq(), 2),
      }),
    ),
  );
  expect(res.map((x) => x.json().created.length)).toEqual([2, 2, 2]);
  expect(k.hashes).toBe(0);

  // Staff still get argon2 temporary passwords, through the 2-lane gate that keeps sign-ins free.
  k.hashes = 0;
  k.peak = 0;
  const added = await Promise.all(
    [0, 1, 2, 3, 4, 5].map((i) =>
      h.call('POST', '/people/teachers', h.adminA, {
        name: 'Teach Er',
        email: `lane-${uniq()}-${i}@example.test`,
        details: { salaryMinor: 100000 },
      }),
    ),
  );
  expect(added.map((x) => x.statusCode)).toEqual(Array(6).fill(201));
  expect(k.hashes).toBe(6);
  expect(k.peak).toBeLessThanOrEqual(2);
}, 120_000);

it('F13: granting the Student role from the role screen respects the plan student cap', async () => {
  const C = await seedTenant(h.db, 'cap2', { plan: 'basic' });
  const c = (await h.login({ email: C.ownerEmail, password: PASSWORD })).cookie;
  const t = await h.teacher(c);
  await plat(sql`
    with u as (insert into users (display_name) select 'Filler ' || g from generate_series(1, 180) g returning id),
    m as (insert into memberships (institution_id, user_id, status) select ${C.institutionId}, id, 'active' from u returning id)
    insert into membership_roles (institution_id, membership_id, role_id)
    select ${C.institutionId}, m.id, r.id from m join roles r on r.institution_id = ${C.institutionId} and r.key = 'student'`);
  const g = await h.call('POST', `/members/${t.userId}/roles`, c, {
    roleId: await roleId(C.institutionId, 'student'),
  });
  expect(g.statusCode).toBe(409);
  expect(g.json().code).toBe('PLAN_STUDENT_LIMIT');
});
