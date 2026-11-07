import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { CoursesService } from '../src/modules/courses/application/courses.service.js';
import { pickLevel } from '../src/modules/identity/application/campus-level.js';
import { PeopleService } from '../src/modules/people/application/people.service.js';
import { TenancyService } from '../src/modules/tenancy/application/tenancy.service.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import type { AuthContext } from '../src/platform/authz/access.js';
import { actorOf } from '../src/platform/authz/actor.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import type { Db } from '../src/platform/db/db.js';
import { CAMPUS_OWNED, ORG_DEFAULT } from './campus-tables.js';
import {
  actorFor,
  addCampus,
  newDb,
  PASSWORD,
  seedTenant,
  TEST_ENCRYPTION_KEY,
  type Tenant,
  testEnv,
} from './fixtures.js';

let db: Db;
let A: Tenant;
const platform = <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) =>
  db.withPlatform({ actor: 'test', action: 'test.read', reason: 'campus test' }, (tx) =>
    tx.execute<T>(q),
  );

beforeAll(async () => {
  db = newDb();
  A = await seedTenant(db, 'campus');
});
afterAll(() => db.close());

describe('campuses exist', () => {
  it('a new organization gets exactly one active Main campus (platform create and sign-up)', async () => {
    const own = await platform<{ id: string; name: string; code: string; status: string }>(
      sql`select id, name, code, status from campuses where institution_id = ${A.institutionId}`,
    );
    expect(own.rows).toEqual([
      { id: A.campusId, name: 'Main campus', code: 'main', status: 'active' },
    ]);

    const tag = Date.now().toString(36);
    const s = await new TenancyService(db).signUpInstitution({
      slug: `su-${tag}`,
      legalName: 'Signed Up School',
      type: 'school',
      owner: { email: `su-${tag}@example.test`, displayName: 'Su Owner', password: PASSWORD },
    });
    const signed = await platform<{ name: string }>(
      sql`select name from campuses where institution_id = ${s.institutionId}`,
    );
    expect(signed.rows).toEqual([{ name: 'Main campus' }]);
  });

  it('campus columns have the right shape', async () => {
    const cols = await platform<{
      table_name: string;
      is_nullable: string;
      column_default: string | null;
    }>(sql`
      select table_name, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and column_name = 'campus_id'`);
    const by = new Map(cols.rows.map((c) => [c.table_name, c]));
    for (const t of CAMPUS_OWNED) {
      expect(by.get(t)?.is_nullable, t).toBe('NO');
      expect(by.get(t)?.column_default, t).toContain('app.campus_id');
    }
    for (const t of ORG_DEFAULT) {
      expect(by.get(t)?.is_nullable, t).toBe('YES');
      expect(by.get(t)?.column_default, t).toContain('app.campus_id');
    }
  });

  it('rows created inside a campus are stamped with it', async () => {
    const c = await new CoursesService(db).create(actorFor(A), { name: 'Stamped' });
    const r = await platform<{ campus_id: string }>(
      sql`select campus_id from courses where id = ${c.id}`,
    );
    expect(r.rows[0]?.campus_id).toBe(A.campusId);
  });
});

describe('campus access', () => {
  it("students work in their own campus and guardians in their children's campuses, never org-wide", async () => {
    const people = new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY));
    const tag = Date.now().toString(36);
    const s = await people.addStudent(actorFor(A), {
      name: 'Access Kid',
      username: `ak${tag}`,
      guardian: { name: 'Access Parent', email: `ap-${tag}@example.test`, phone: '+923001234567' },
    });
    const rows = await platform<{ user_id: string; membership_id: string; key: string }>(sql`
      select m.user_id, m.id as membership_id, r.key from memberships m
      join membership_roles mr on mr.membership_id = m.id
      join roles r on r.id = mr.role_id
      where m.institution_id = ${A.institutionId} and r.key in ('student', 'guardian')
        and m.user_id in (select gl.guardian_user_id from guardian_links gl where gl.institution_id = ${A.institutionId}
                          union select st.user_id from students st where st.institution_id = ${A.institutionId})`);
    const tenancy = new TenancyService(db);
    const studentRow = rows.rows.find((r) => r.membership_id === s.membershipId);
    const guardianRow = rows.rows.find((r) => r.key === 'guardian');
    for (const r of [studentRow, guardianRow]) {
      expect(r, 'member row').toBeDefined();
      const access = await tenancy.campusAccess(
        A.institutionId,
        (r as { user_id: string }).user_id,
        (r as { membership_id: string }).membership_id,
      );
      expect(access).toEqual({
        orgWide: false,
        campuses: [{ id: A.campusId, name: 'Main campus' }],
      });
    }
  });
});

describe('levels', () => {
  const access = (orgWide: boolean, ids: string[]) => ({
    orgWide,
    campuses: ids.map((id) => ({ id, name: id })),
  });

  it('pickLevel: stored choice if allowed, org level only for org-wide with 2+ campuses', () => {
    expect(pickLevel(null, access(true, ['a']))).toEqual({ campusId: 'a', orgLevel: false });
    expect(pickLevel(null, access(true, ['a', 'b']))).toEqual({ campusId: null, orgLevel: true });
    expect(pickLevel('b', access(true, ['a', 'b']))).toEqual({ campusId: 'b', orgLevel: false });
    expect(pickLevel(null, access(false, ['a', 'b']))).toEqual({ campusId: 'a', orgLevel: false });
    // stored campus archived or no longer allowed: silent fall back (Review Focus 2)
    expect(pickLevel('gone', access(false, ['a']))).toEqual({ campusId: 'a', orgLevel: false });
    expect(pickLevel('gone', access(true, ['a', 'b']))).toEqual({
      campusId: null,
      orgLevel: true,
    });
    expect(pickLevel(null, access(false, []))).toEqual({ campusId: null, orgLevel: false });
  });

  it('actorOf refuses a session with no campus and no org level (Review Focus 3)', () => {
    const base = {
      sessionId: 's',
      userId: A.ownerUserId,
      institutionId: A.institutionId,
      permissions: new Set<string>(),
      mfaVerified: true,
      mfaRequired: false,
      roles: [],
      mustChangePassword: false,
      campuses: [],
      canOrgLevel: false,
    };
    expect(() => actorOf({ ...base, campusId: null, orgLevel: false } as AuthContext)).toThrow(
      expect.objectContaining({ code: 'CAMPUS_NOT_SELECTED' }),
    );
    expect(actorOf({ ...base, campusId: 'c', orgLevel: false } as AuthContext).campus).toEqual({
      campusId: 'c',
    });
    expect(actorOf({ ...base, campusId: null, orgLevel: true } as AuthContext).campus).toEqual({
      orgLevel: true,
    });
  });
});

describe('switching level over HTTP', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let M: Tenant; // multi-campus organization
  let north: string;
  const ORIGIN = { origin: 'http://localhost:3000' };
  const json = { ...ORIGIN, 'content-type': 'application/json' };
  const cookieOf = (res: { cookies: { name: string; value: string }[] }, fallback = '') => {
    const c = res.cookies.find((x) => x.name === 'edura_session');
    return c ? `edura_session=${c.value}` : fallback;
  };
  const login = async (payload: Record<string, unknown>) =>
    cookieOf(await app.inject({ method: 'POST', url: '/v1/auth/login', headers: json, payload }));
  const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      headers: { cookie, ...(payload === undefined ? ORIGIN : json) },
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
  const scope = async (cookie: string, campusId: string | null) => {
    const res = await call('POST', '/v1/auth/scope', cookie, { campusId });
    return { res, cookie: cookieOf(res, cookie) };
  };
  const names = async (cookie: string) =>
    ((await call('GET', '/v1/courses', cookie)).json() as { name: string }[]).map((c) => c.name);

  beforeAll(async () => {
    app = await createApp(testEnv());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    M = await seedTenant(db, 'multi');
    north = await addCampus(db, M, 'North Campus');
  });
  afterAll(() => closeApp(app));

  it('a single-campus owner lands inside Main campus and cannot choose org level', async () => {
    const c = await login({ email: A.ownerEmail, password: PASSWORD });
    const me = (await call('GET', '/v1/auth/me', c)).json();
    expect(me).toMatchObject({
      campus: { id: A.campusId, name: 'Main campus' },
      campuses: [{ id: A.campusId, name: 'Main campus' }],
      orgLevel: false,
      canOrgLevel: false,
    });
    const r = await scope(c, null);
    expect(r.res.statusCode).toBe(403);
    expect(r.res.json().code).toBe('CAMPUS_NOT_ALLOWED');
  });

  it('a multi-campus owner lands at org level, must pick a campus to create, and sees every campus from org level', async () => {
    const org = await login({ email: M.ownerEmail, password: PASSWORD });
    expect((await call('GET', '/v1/auth/me', org)).json()).toMatchObject({
      campus: null,
      orgLevel: true,
      canOrgLevel: true,
    });
    // Review Focus 1: a create at org level gets a clear code, not a 500.
    const nowhere = await call('POST', '/v1/courses', org, { name: 'Nowhere course' });
    expect(nowhere.statusCode).toBe(403);
    expect(nowhere.json().code).toBe('CAMPUS_NOT_SELECTED');

    const inNorth = await scope(org, north);
    expect(inNorth.res.statusCode).toBe(200);
    expect(inNorth.res.json()).toEqual({ campusId: north });
    expect((await call('GET', '/v1/auth/me', org)).statusCode).toBe(401); // old token revoked
    expect((await call('GET', '/v1/auth/me', inNorth.cookie)).json()).toMatchObject({
      campus: { id: north, name: 'North Campus' },
      orgLevel: false,
    });
    expect(
      (await call('POST', '/v1/courses', inNorth.cookie, { name: 'North course' })).statusCode,
    ).toBe(201);

    const inMain = await scope(inNorth.cookie, M.campusId);
    expect(
      (await call('POST', '/v1/courses', inMain.cookie, { name: 'Main course' })).statusCode,
    ).toBe(201);
    expect(await names(inMain.cookie)).toContain('Main course');
    expect(await names(inMain.cookie)).not.toContain('North course');

    // Review Focus 4: org level lists every campus.
    const back = await scope(inMain.cookie, null);
    expect(back.res.statusCode).toBe(200);
    expect(await names(back.cookie)).toEqual(
      expect.arrayContaining(['Main course', 'North course']),
    );
  });

  it('a teacher stays in their campus: other campuses, org level and other organizations are refused', async () => {
    const people = new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY));
    const t = await people.addTeacher(actorFor(M), {
      name: 'Main Teacher',
      email: `mt-${Date.now().toString(36)}@example.test`,
    });
    const c = await login({ email: t.email, password: t.tempPassword });
    const changed = await call('POST', '/v1/auth/change-password', c, {
      currentPassword: t.tempPassword,
      newPassword: PASSWORD,
    });
    expect(changed.statusCode, changed.body).toBe(204);
    const tc = cookieOf(changed, c);
    expect((await call('GET', '/v1/auth/me', tc)).json()).toMatchObject({
      campus: { id: M.campusId },
      campuses: [{ id: M.campusId, name: 'Main campus' }],
      orgLevel: false,
      canOrgLevel: false,
    });
    for (const target of [north, null, A.campusId]) {
      const r = await scope(tc, target);
      expect(r.res.statusCode, String(target)).toBe(403);
      expect(r.res.json().code).toBe('CAMPUS_NOT_ALLOWED');
    }
    // the teacher's courses list still works inside their campus
    expect((await call('GET', '/v1/courses', tc)).statusCode).toBe(200);
  });

  it('a student lands in their own campus (Review Focus 5)', async () => {
    const people = new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY));
    const tag = Date.now().toString(36);
    const s = await people.addStudent(actorFor(M), {
      name: 'Main Kid',
      username: `mk${tag}`,
      guardian: { name: 'MK Parent', email: `mkp-${tag}@example.test`, phone: '+923001234567' },
    });
    await db.withPlatform({ actor: 't', action: 't', reason: 'activate' }, (tx) =>
      tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, s.membershipId)),
    );
    const c = await login({ school: M.slug, username: s.username, password: s.tempPassword });
    expect((await call('GET', '/v1/auth/me', c)).json()).toMatchObject({
      campus: { id: M.campusId, name: 'Main campus' },
      orgLevel: false,
      canOrgLevel: false,
    });
  });

  it('rejects a malformed scope body', async () => {
    const c = await login({ email: A.ownerEmail, password: PASSWORD });
    for (const body of [{}, { campusId: 'nope' }]) {
      const r = await call('POST', '/v1/auth/scope', c, body);
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('VALIDATION_FAILED');
    }
  });
});
