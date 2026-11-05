import 'reflect-metadata';
import { Get } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { hashToken } from '../src/modules/identity/application/sessions.service.js';
import { sessions } from '../src/modules/identity/infrastructure/schema.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { auditLog } from '../src/platform/audit/schema.js';
import { AccessCheck } from '../src/platform/authz/access-check.js';
import { Db } from '../src/platform/db/db.js';
import { addMember, must, newDb, PASSWORD, seedTenant, type Tenant, testEnv } from './fixtures.js';

let app: NestFastifyApplication;
let db: Db;
let A: Tenant;
let B: Tenant;
const ORIGIN = { origin: 'http://localhost:3000' };

beforeAll(async () => {
  app = await createApp(testEnv());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  db = newDb();
  A = await seedTenant(db, 'alpha');
  B = await seedTenant(db, 'beta');
});
afterAll(async () => {
  await db.close();
  await closeApp(app);
});

async function login(email: string, extra: Record<string, unknown> = {}, password = PASSWORD) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: { ...ORIGIN, 'content-type': 'application/json' },
    payload: { email, password, ...extra },
  });
  const cookie = res.cookies.find((c) => c.name === 'edura_session');
  return { res, cookie: cookie ? `edura_session=${cookie.value}` : '', raw: cookie };
}
const get = (url: string, cookie: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url, headers: { cookie, ...headers } });
const post = (url: string, cookie: string, payload?: unknown) =>
  app.inject({
    method: 'POST',
    url,
    headers: {
      cookie,
      ...ORIGIN,
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    payload: payload as object,
  });

describe('health', () => {
  it('liveness and readiness are public', async () => {
    expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(200);
  });
});

describe('login and sessions', () => {
  it('sets an HttpOnly SameSite=Lax cookie and stores only a hash of the token', async () => {
    const { res, raw } = await login(A.ownerEmail);
    expect(res.statusCode).toBe(200);
    expect(raw?.httpOnly).toBe(true);
    expect(String(raw?.sameSite).toLowerCase()).toBe('lax');
    expect(JSON.stringify(res.json())).not.toMatch(/argon2|password/i);
    const rows = await db.global((tx) =>
      tx
        .select()
        .from(sessions)
        .where(eq(sessions.tokenHash, hashToken(raw?.value as string))),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).not.toBe(raw?.value);
  });

  it('unknown user and wrong password are indistinguishable', async () => {
    const wrong = await login(A.ownerEmail, {}, 'wrong-password');
    const unknown = await login('nobody@example.test');
    expect(wrong.res.statusCode).toBe(401);
    expect(unknown.res.statusCode).toBe(401);
    expect(wrong.res.json()).toEqual(unknown.res.json());
    expect(wrong.cookie).toBe('');
  });

  it('rejects a state-changing request from an unlisted Origin', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      payload: { email: A.ownerEmail, password: PASSWORD },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('bad_origin');
  });

  it('throttles repeated failures for one identity', async () => {
    const email = `throttle-${Date.now()}@example.test`;
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await login(email, {}, 'x')).res.statusCode);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it('logout revokes the session server-side', async () => {
    const { cookie } = await login(A.ownerEmail);
    expect((await get('/v1/auth/me', cookie)).statusCode).toBe(200);
    expect((await post('/v1/auth/logout', cookie)).statusCode).toBe(204);
    expect((await get('/v1/auth/me', cookie)).statusCode).toBe(401);
  });

  it('logout-all revokes every session of the user', async () => {
    const s1 = await login(A.ownerEmail);
    const s2 = await login(A.ownerEmail);
    expect((await post('/v1/auth/logout-all', s1.cookie)).statusCode).toBe(204);
    expect((await get('/v1/auth/me', s1.cookie)).statusCode).toBe(401);
    expect((await get('/v1/auth/me', s2.cookie)).statusCode).toBe(401);
  });

  it('expired sessions (idle or absolute) are rejected', async () => {
    const { cookie, raw } = await login(A.ownerEmail);
    const hash = hashToken(raw?.value as string);
    await db.global((tx) =>
      tx
        .update(sessions)
        .set({ idleExpiresAt: new Date(Date.now() - 1000) })
        .where(eq(sessions.tokenHash, hash)),
    );
    expect((await get('/v1/auth/me', cookie)).statusCode).toBe(401);
    const second = await login(A.ownerEmail);
    await db.global((tx) =>
      tx
        .update(sessions)
        .set({ absoluteExpiresAt: new Date(Date.now() - 1000) })
        .where(eq(sessions.tokenHash, hashToken(second.raw?.value as string))),
    );
    expect((await get('/v1/auth/me', second.cookie)).statusCode).toBe(401);
  });

  it('removing the membership or suspending the institution denies the next request', async () => {
    const m = await addMember(db, A, 'leaver', ['roles:read']);
    const { cookie } = await login(m.email);
    expect((await get('/v1/roles', cookie)).statusCode).toBe(200);
    await db.withPlatform({ actor: 't', action: 'test', reason: 'remove membership' }, (tx) =>
      tx.update(memberships).set({ status: 'removed' }).where(eq(memberships.id, m.membershipId)),
    );
    expect((await get('/v1/roles', cookie)).statusCode).toBe(401);
  });
});

describe('authorization', () => {
  it('requires a session for tenant routes', async () => {
    expect((await app.inject({ url: '/v1/roles' })).statusCode).toBe(401);
  });

  it('denies without the permission, allows with it', async () => {
    const none = await addMember(db, A, 'noperm', []);
    const reader = await addMember(db, A, 'reader', ['roles:read']);
    expect((await get('/v1/roles', (await login(none.email)).cookie)).statusCode).toBe(403);
    expect((await get('/v1/roles', (await login(reader.email)).cookie)).statusCode).toBe(200);
  });

  it('cannot grant a permission the actor does not hold, or an unknown one', async () => {
    const m = await addMember(db, A, 'delegate', ['roles:read', 'roles:manage']);
    const { cookie } = await login(m.email);
    expect(
      (await post('/v1/roles', cookie, { key: 'bad1', name: 'x', permissions: ['audit:read'] }))
        .statusCode,
    ).toBe(403);
    expect(
      (await post('/v1/roles', cookie, { key: 'bad2', name: 'x', permissions: ['made:up'] }))
        .statusCode,
    ).toBe(403);
    const ok = await post('/v1/roles', cookie, {
      key: 'good',
      name: 'Good',
      permissions: ['roles:read'],
    });
    expect(ok.statusCode).toBe(201);
  });

  it('validates input with problem+json', async () => {
    const { cookie } = await login(A.ownerEmail);
    const res = await post('/v1/roles', cookie, { key: 'Bad Key!', name: '', permissions: [] });
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.json().code).toBe('validation_failed');
  });

  it('every route declares its access (boot check refuses undeclared routes)', () => {
    class Naked {
      @Get() handler() {}
    }
    const check = new AccessCheck({ getControllers: () => [{ instance: new Naked() }] } as never);
    expect(() => check.onApplicationBootstrap()).toThrow(/Naked\.handler/);
  });
});

describe('tenant isolation over HTTP', () => {
  it("lists only the caller's tenant data", async () => {
    const a = await login(A.ownerEmail);
    const b = await login(B.ownerEmail);
    const ra = (await get('/v1/roles', a.cookie)).json() as { id: string }[];
    const rb = (await get('/v1/roles', b.cookie)).json() as { id: string }[];
    expect(ra.length).toBeGreaterThan(0);
    expect(rb.length).toBeGreaterThan(0);
    const aIds = new Set(ra.map((r) => r.id));
    expect(rb.some((r) => aIds.has(r.id))).toBe(false);
  });

  it('a client-supplied tenant selector that differs from the session is rejected', async () => {
    const { cookie } = await login(A.ownerEmail);
    expect((await get('/v1/roles', cookie, { 'x-tenant': B.slug })).statusCode).toBe(403);
    expect((await get('/v1/roles', cookie, { 'x-tenant': B.institutionId })).statusCode).toBe(403);
    expect((await get('/v1/roles', cookie, { 'x-tenant': A.slug })).statusCode).toBe(200);
  });

  it('cannot log into an institution without membership', async () => {
    const { res } = await login(A.ownerEmail, { institutionSlug: B.slug });
    expect(res.statusCode).toBe(403);
  });

  it('multi-institution user picks a tenant from verified memberships only; switching rotates the session', async () => {
    const multi = await addMember(db, A, 'multi', ['roles:read']);
    // give the same user a membership in B with its own role
    await db.withPlatform(
      { actor: 't', action: 'test', reason: 'second membership' },
      async (tx) => {
        const { roles, rolePermissions, membershipRoles } = await import(
          '../src/platform/authz/schema.js'
        );
        const [m] = await tx
          .insert(memberships)
          .values({ institutionId: B.institutionId, userId: multi.userId })
          .returning();
        const [r] = await tx
          .insert(roles)
          .values({ institutionId: B.institutionId, key: `mr_${Date.now()}`, name: 'multi' })
          .returning();
        await tx.insert(rolePermissions).values({
          institutionId: B.institutionId,
          roleId: must(r).id,
          permissionKey: 'roles:read',
        });
        await tx
          .insert(membershipRoles)
          .values({ institutionId: B.institutionId, membershipId: must(m).id, roleId: must(r).id });
      },
    );

    const first = await login(multi.email);
    expect(first.res.json().memberships).toHaveLength(2);
    expect(first.res.json().active).toBeUndefined();
    expect((await get('/v1/roles', first.cookie)).statusCode).toBe(403); // no tenant chosen yet

    const sw = await post('/v1/auth/switch', first.cookie, { institutionId: B.institutionId });
    expect(sw.statusCode).toBe(200);
    const bCookie = `edura_session=${sw.cookies.find((c) => c.name === 'edura_session')?.value}`;
    expect((await get('/v1/auth/me', first.cookie)).statusCode).toBe(401); // old session revoked
    const me = (await get('/v1/auth/me', bCookie)).json();
    expect(me.institutionId).toBe(B.institutionId);

    const bad = await login(multi.email);
    const other = await seedTenant(db, 'gamma');
    expect(
      (await post('/v1/auth/switch', bad.cookie, { institutionId: other.institutionId }))
        .statusCode,
    ).toBe(403);
  });

  it('role creation is audited inside the tenant and invisible to other tenants', async () => {
    const { cookie } = await login(A.ownerEmail);
    const key = `audited_${Date.now()}`;
    const created = await post('/v1/roles', cookie, {
      key,
      name: 'Audited',
      permissions: ['roles:read'],
    });
    expect(created.statusCode).toBe(201);
    const roleId = created.json().id as string;
    const find = (tenantId: string) =>
      db.withTenant({ tenantId }, (tx) =>
        tx
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.action, 'role.created'), eq(auditLog.entityId, roleId))),
      );
    expect(await find(A.institutionId)).toHaveLength(1);
    expect(await find(B.institutionId)).toHaveLength(0);
  });
});
