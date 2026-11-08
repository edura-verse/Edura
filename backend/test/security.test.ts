import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { ACCESS_KEY, type Access } from '../src/platform/authz/access.js';
import { loadEnv } from '../src/platform/config/env.js';
import type { Db } from '../src/platform/db/db.js';
import { addMember, newDb, PASSWORD, seedTenant, type Tenant, testEnv } from './fixtures.js';

const ORIGIN = { origin: 'http://localhost:3000' };
const apps: NestFastifyApplication[] = [];
let db: Db;
let T: Tenant;

async function boot(overrides: Record<string, string> = {}) {
  const app = await createApp(testEnv(overrides));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  apps.push(app);
  return app;
}

beforeAll(async () => {
  db = newDb();
  T = await seedTenant(db, 'sec');
});
afterAll(async () => {
  await db.close();
  for (const a of apps) await closeApp(a);
});

async function login(app: NestFastifyApplication, email: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: { ...ORIGIN, 'content-type': 'application/json' },
    payload: { email, password: PASSWORD },
  });
  return `edura_session=${res.cookies.find((c) => c.name === 'edura_session')?.value}`;
}

describe('login is enforced by the backend on every route', () => {
  it('every non-public route answers 401 without a session; the public list is fixed', async () => {
    const app = await boot();
    const wrappers = app.get(DiscoveryService).getControllers();
    const verbs = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
    const swept: string[] = [];
    const publicRoutes: string[] = [];

    for (const w of wrappers) {
      const instance = w.instance as object;
      const ctor = instance.constructor;
      const base = String(Reflect.getMetadata('path', ctor) ?? '');
      for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(instance))) {
        const fn = (instance as Record<string, unknown>)[name];
        if (typeof fn !== 'function') continue;
        const method = Reflect.getMetadata('method', fn) as RequestMethod | undefined;
        if (method === undefined) continue;
        const sub = String(Reflect.getMetadata('path', fn) ?? '');
        const access = (Reflect.getMetadata(ACCESS_KEY, fn) ??
          Reflect.getMetadata(ACCESS_KEY, ctor)) as Access;
        const probe = ['healthz', 'readyz'].includes(sub) ? '' : '/v1';
        const url = `${probe}/${[base, sub].filter(Boolean).join('/')}`
          .replace(/\/+/g, '/')
          .replace(/(.)\/$/, '$1');
        const verb = verbs[method] as string;
        const label = `${verb} ${url}`;
        if (access.kind === 'public') {
          publicRoutes.push(label);
          continue;
        }
        const res = await app.inject({
          method: verb as 'GET',
          url,
          headers: { ...ORIGIN, 'content-type': 'application/json' },
          payload: verb === 'GET' ? undefined : '{}',
        });
        expect(res.statusCode, `${label} must require a session`).toBe(401);
        expect(res.json().code).toBe('AUTH_UNAUTHENTICATED');
        swept.push(label);
      }
    }
    expect(swept.length).toBeGreaterThan(5);
    // Adding a public route is a security decision: it must be added here deliberately.
    expect(publicRoutes.sort()).toEqual([
      'GET /healthz',
      'GET /readyz',
      'POST /v1/auth/login',
      'POST /v1/signup', // public organization sign-up (rate limited, one narrow DB function)
    ]);
  });

  it('forged, malformed and empty session cookies are all 401', async () => {
    const app = await boot();
    for (const c of [
      'edura_session=',
      'edura_session=forged',
      `edura_session=${'a'.repeat(5000)}`,
    ]) {
      expect((await app.inject({ url: '/v1/auth/me', headers: { cookie: c } })).statusCode).toBe(
        401,
      );
    }
  });
});

describe('rate limiting', () => {
  it('limits every request per IP, sets Retry-After, exempts health probes', async () => {
    const app = await boot({ RATE_LIMIT_IP_PER_MINUTE: '5' });
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await app.inject({ url: '/v1/roles' })).statusCode);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429, 429]);
    const blocked = await app.inject({ url: '/v1/roles' });
    expect(blocked.json().code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200);
  });

  it('cannot be evaded by spoofing X-Forwarded-For when no proxy is trusted', async () => {
    const app = await boot({ RATE_LIMIT_IP_PER_MINUTE: '3' });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({
        url: '/v1/roles',
        headers: { 'x-forwarded-for': `10.0.0.${i}` },
      });
      codes.push(r.statusCode);
    }
    expect(codes).toEqual([401, 401, 401, 429, 429]);
  });

  it('believes X-Forwarded-For only from a listed proxy, and only its own (rightmost) entry', async () => {
    // app.inject connects from 127.0.0.1, standing in for the web app on the same host.
    const app = await boot({ RATE_LIMIT_IP_PER_MINUTE: '2', TRUSTED_PROXIES: '127.0.0.1,::1' });
    const hit = (xff: string) =>
      app
        .inject({ url: '/v1/roles', headers: { 'x-forwarded-for': xff } })
        .then((r) => r.statusCode);
    // Two visitors behind the web app get their own budgets (no shared "proxy IP" bucket).
    expect([await hit('203.0.113.1'), await hit('203.0.113.1'), await hit('203.0.113.1')]).toEqual([
      401, 401, 429,
    ]);
    expect(await hit('203.0.113.2')).toBe(401);
    // A visitor who prepends a fake address is still counted as the address the proxy appended.
    expect(await hit('198.51.100.9, 203.0.113.1')).toBe(429);
  });

  it('rejects a malformed trusted-proxy list', () => {
    const base = { DATABASE_URL: 'postgres://x', APP_ENCRYPTION_KEY: 'k' };
    expect(() => loadEnv({ ...base, TRUSTED_PROXIES: 'true' })).toThrow(/TRUSTED_PROXIES/);
    expect(loadEnv({ ...base, TRUSTED_PROXIES: '10.0.0.0/8, ::1' }).TRUSTED_PROXIES).toEqual([
      '10.0.0.0/8',
      '::1',
    ]);
  });

  it('limits changes per person well below reads', async () => {
    const app = await boot({ RATE_LIMIT_USER_WRITES_PER_MINUTE: '2' });
    const cookie = await login(app, T.ownerEmail);
    const ask = () =>
      app
        .inject({
          method: 'POST',
          url: '/v1/assistant/ask',
          headers: { ...ORIGIN, cookie, 'content-type': 'application/json' },
          payload: { text: 'hello' },
        })
        .then((r) => r.statusCode);
    expect([await ask(), await ask(), await ask()]).toEqual([200, 200, 429]);
    // Reads are not counted against the write budget.
    expect((await app.inject({ url: '/v1/auth/me', headers: { cookie } })).statusCode).toBe(200);
  });

  it('limits per authenticated user', async () => {
    const app = await boot({ RATE_LIMIT_USER_PER_MINUTE: '3' });
    const cookie = await login(app, T.ownerEmail);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++)
      codes.push((await app.inject({ url: '/v1/auth/me', headers: { cookie } })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });

  it('a role granted or removed in the app applies on the very next request (access cache)', async () => {
    const app = await boot();
    const admin = await addMember(db, T, 'cacheadmin', [
      'members:read',
      'members:manage',
      'roles:read',
      'roles:manage',
    ]);
    const target = await addMember(db, T, 'cachetarget', ['roles:read']);
    const [a, t] = [await login(app, admin.email), await login(app, target.email)];
    const call = (
      method: 'GET' | 'POST' | 'DELETE',
      url: string,
      cookie: string,
      payload?: object,
    ) =>
      app.inject({
        method,
        url: `/v1${url}`,
        headers: { ...ORIGIN, cookie, ...(payload ? { 'content-type': 'application/json' } : {}) },
        ...(payload ? { payload } : {}),
      });

    expect((await call('GET', '/members', t)).statusCode).toBe(403); // also warms the cache
    const role = (
      await call('POST', '/roles', a, { name: 'Viewer', permissions: ['members:read'] })
    ).json<{
      id: string;
    }>();
    expect(
      (await call('POST', `/members/${target.userId}/roles`, a, { roleId: role.id })).statusCode,
    ).toBe(204);
    expect((await call('GET', '/members', t)).statusCode).toBe(200);
    expect((await call('DELETE', `/members/${target.userId}/roles/${role.id}`, a)).statusCode).toBe(
      204,
    );
    expect((await call('GET', '/members', t)).statusCode).toBe(403);
  });

  it('limits per tenant across different users', async () => {
    const app = await boot({ RATE_LIMIT_TENANT_PER_MINUTE: '4' });
    const a = await login(app, T.ownerEmail);
    const m = await addMember(db, T, 'tenantlimit', ['roles:read']);
    const b = await login(app, m.email);
    const codes: number[] = [];
    for (const cookie of [a, b, a, b, a]) {
      codes.push((await app.inject({ url: '/v1/auth/me', headers: { cookie } })).statusCode);
    }
    expect(codes).toEqual([200, 200, 200, 200, 429]);
  });

  it('throttles one-time-code guessing at MFA enrolment', async () => {
    const app = await boot();
    const t = await seedTenant(db, 'mfalimit', { keepMfa: true });
    const cookie = await login(app, t.ownerEmail);
    const call = (url: string, payload?: unknown) =>
      app.inject({
        method: 'POST',
        url,
        headers: { cookie, ...ORIGIN, ...(payload ? { 'content-type': 'application/json' } : {}) },
        payload: payload as object,
      });
    expect((await call('/v1/auth/mfa/setup')).statusCode).toBe(200);
    const codes: number[] = [];
    for (let i = 0; i < 12; i++)
      codes.push((await call('/v1/auth/mfa/confirm', { code: '000000' })).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });
});

describe('transport and header hardening', () => {
  it('sends restrictive security headers on every response', async () => {
    const app = await boot();
    const h = (await app.inject({ url: '/healthz' })).headers;
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['referrer-policy']).toBe('no-referrer');
    expect(h['content-security-policy']).toContain("default-src 'none'");
    expect(h['cache-control']).toBe('no-store');
    expect(h['x-powered-by']).toBeUndefined();
  });

  it('rejects oversized bodies', async () => {
    const app = await boot();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { ...ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'a@b.test', password: 'x'.repeat(300_000) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects unlisted Origins on state-changing requests (CSRF)', async () => {
    const app = await boot();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('ORIGIN_NOT_ALLOWED');
  });
});

describe('configuration safety', () => {
  const base = { DATABASE_URL: 'postgres://x', APP_ENCRYPTION_KEY: 'k' };

  it('production refuses an insecure cookie name or a non-TLS database', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', DATABASE_SSL: 'require' })).toThrow(
      /__Host-/,
    );
    expect(() =>
      loadEnv({ ...base, NODE_ENV: 'production', SESSION_COOKIE_NAME: '__Host-s' }),
    ).toThrow(/DATABASE_SSL/);
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        SESSION_COOKIE_NAME: '__Host-s',
        DATABASE_SSL: 'require',
      }),
    ).not.toThrow();
  });

  it('production refuses the published local-dev key and dev database passwords', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      SESSION_COOKIE_NAME: '__Host-s',
      DATABASE_SSL: 'require',
    };
    expect(() =>
      loadEnv({ ...prod, APP_ENCRYPTION_KEY: 'ZGV2LW9ubHktZmFrZS1rZXktMzItYnl0ZXMtbG5nISE=' }),
    ).toThrow(/APP_ENCRYPTION_KEY/);
    expect(() =>
      loadEnv({ ...prod, DATABASE_URL: 'postgres://app_runtime:app_runtime_dev@db:5432/edura' }),
    ).toThrow(/DATABASE_URL/);
    expect(() => loadEnv(prod)).not.toThrow();
  });

  it('binds to loopback by default and the API env cannot carry the cross-tenant role', () => {
    const env = loadEnv({ ...base, PLATFORM_DATABASE_URL: 'postgres://platform' });
    expect(env.HOST).toBe('127.0.0.1');
    expect(env.TRUSTED_PROXIES).toEqual([]);
    expect(Object.keys(env)).not.toContain('PLATFORM_DATABASE_URL');
  });
});
