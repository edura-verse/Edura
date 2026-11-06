import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import type { Db } from '../src/platform/db/db.js';
import { newDb, PASSWORD, seedTenant, type Tenant, testEnv } from './fixtures.js';

let app: NestFastifyApplication;
let db: Db;
let T: Tenant;
let cookie = '';
const ORIGIN = { origin: 'http://localhost:3000' };

beforeAll(async () => {
  app = await createApp(testEnv());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  db = newDb();
  T = await seedTenant(db, 'errs');
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: { ...ORIGIN, 'content-type': 'application/json' },
    payload: { email: T.ownerEmail, password: PASSWORD },
  });
  cookie = `edura_session=${res.cookies.find((c) => c.name === 'edura_session')?.value}`;
});
afterAll(async () => {
  await db.close();
  await closeApp(app);
});

const post = (url: string, payload: unknown, raw?: string) =>
  app.inject({
    method: 'POST',
    url,
    headers: { cookie, ...ORIGIN, 'content-type': 'application/json' },
    payload: raw ?? (payload as object),
  });

describe('standardized error responses', () => {
  it('every error is problem+json with a catalogued code, urn type and request id', async () => {
    const res = await app.inject({ url: '/v1/roles' });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    const body = res.json();
    expect(body).toMatchObject({
      type: 'urn:edura:error:AUTH_UNAUTHENTICATED',
      status: 401,
      code: 'AUTH_UNAUTHENTICATED',
    });
    expect(typeof body.requestId).toBe('string');
  });

  it('unknown routes are RESOURCE_NOT_FOUND', async () => {
    const res = await app.inject({ url: '/v1/nope', headers: { cookie } });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('RESOURCE_NOT_FOUND');
  });

  it('malformed JSON is BAD_REQUEST, not an internal error', async () => {
    const res = await post('/v1/roles', undefined, '{not json');
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('validation failures list field errors under VALIDATION_FAILED', async () => {
    const res = await post('/v1/roles', { key: 'Bad Key', name: '', permissions: [] });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_FAILED');
    expect(res.json().detail.some((d: { path: string }) => d.path === 'key')).toBe(true);
  });

  it('a duplicate unique key is RESOURCE_CONFLICT (409), not a 500', async () => {
    const body = { key: 'dupe_role', name: 'Dupe', permissions: ['roles:read'] };
    expect((await post('/v1/roles', body)).statusCode).toBe(201);
    const second = await post('/v1/roles', body);
    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe('RESOURCE_CONFLICT');
  });

  it('authorization and tenancy errors use their domain codes', async () => {
    const unknown = await post('/v1/roles', {
      key: 'r_unknown',
      name: 'X',
      permissions: ['made:up'],
    });
    expect(unknown.json().code).toBe('ROLE_UNKNOWN_PERMISSION');
    const mismatch = await app.inject({
      url: '/v1/roles',
      headers: { cookie, 'x-tenant': 'someone-else' },
    });
    expect(mismatch.json().code).toBe('TENANT_MISMATCH');
  });
});
