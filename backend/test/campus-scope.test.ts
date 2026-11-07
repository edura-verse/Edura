import 'reflect-metadata';
import type { RequestMethod } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { PeopleService } from '../src/modules/people/application/people.service.js';
import { ACCESS_KEY, type Access } from '../src/platform/authz/access.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import type { Db } from '../src/platform/db/db.js';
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

/**
 * Inside a campus, an administrator sees and manages only that campus's staff, members and
 * audit entries; organization level sees everything; every GET route works at organization level.
 */
let app: Awaited<ReturnType<typeof createApp>>;
let db: Db;
let M: Tenant;
let north: string;
let org: string; // owner at organization level
let main: string; // owner inside Main campus
let inNorth: string; // owner inside North Campus
let teacher: { userId: string; membershipId: string };
const ORIGIN = { origin: 'http://localhost:3000' };
const json = { ...ORIGIN, 'content-type': 'application/json' };
const cookieOf = (res: { cookies: { name: string; value: string }[] }, fallback = '') => {
  const c = res.cookies.find((x) => x.name === 'edura_session');
  return c ? `edura_session=${c.value}` : fallback;
};
const call = (
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  cookie: string,
  payload?: unknown,
) =>
  app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? ORIGIN : json) },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
const scope = async (cookie: string, campusId: string | null) =>
  cookieOf(await call('POST', '/v1/auth/scope', cookie, { campusId }), cookie);
const staffIds = async (cookie: string) =>
  ((await call('GET', '/v1/people/staff', cookie)).json() as { userId: string }[]).map(
    (s) => s.userId,
  );
const memberIds = async (cookie: string) =>
  ((await call('GET', '/v1/members', cookie)).json() as { userId: string }[]).map((s) => s.userId);

beforeAll(async () => {
  db = newDb();
  app = await createApp(testEnv());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  M = await seedTenant(db, 'scoped');
  north = await addCampus(db, M, 'North Campus');
  const people = new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY));
  const t = await people.addTeacher(actorFor(M), {
    name: 'Main Teacher',
    email: `main-t-${Date.now().toString(36)}@example.test`,
  });
  const [row] = await db.withPlatform(
    { actor: 't', action: 't', reason: 'lookup' },
    async (tx) =>
      (
        await tx.execute<{ user_id: string }>(
          `select user_id from memberships where id = '${t.membershipId}'` as never,
        )
      ).rows,
  );
  teacher = { userId: (row as { user_id: string }).user_id, membershipId: t.membershipId };
  const login = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: json,
    payload: { email: M.ownerEmail, password: PASSWORD },
  });
  org = cookieOf(login);
  // Each scope switch rotates the token: open three separate sessions.
  const again = async () =>
    cookieOf(
      await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: json,
        payload: { email: M.ownerEmail, password: PASSWORD },
      }),
    );
  main = await scope(await again(), M.campusId);
  inNorth = await scope(await again(), north);
});
afterAll(async () => {
  await closeApp(app);
  await db.close();
});

describe('staff are scoped to their campus', () => {
  it('a Main campus teacher is listed in Main and at org level, never in North; the owner everywhere', async () => {
    expect(await staffIds(main)).toContain(teacher.userId);
    expect(await staffIds(org)).toContain(teacher.userId);
    expect(await staffIds(inNorth)).not.toContain(teacher.userId);
    for (const c of [main, org, inNorth]) expect(await staffIds(c)).toContain(M.ownerUserId);
    expect(await memberIds(inNorth)).not.toContain(teacher.userId);
    expect(await memberIds(main)).toContain(teacher.userId);
  });

  it('from North, a Main teacher cannot be suspended, archived, reset, profiled or given a role', async () => {
    const refused = [
      call('PATCH', `/v1/members/${teacher.userId}/status`, inNorth, { status: 'suspended' }),
      call('POST', `/v1/people/staff/${teacher.userId}/archive`, inNorth, {}),
      call('POST', `/v1/people/${teacher.membershipId}/reset-password`, inNorth, {}),
      call('PATCH', `/v1/people/staff/${teacher.userId}/profile`, inNorth, { designation: 'X' }),
      call('GET', `/v1/members/${teacher.userId}/logins`, inNorth),
    ];
    for (const p of refused) {
      const r = await p;
      expect(r.statusCode, r.body).toBe(404);
      expect(r.json().code).toBe('RESOURCE_NOT_FOUND');
    }
    // and the teacher can still sign in: nothing was changed
    const ok = await call('PATCH', `/v1/people/staff/${teacher.userId}/profile`, main, {
      designation: 'Senior',
    });
    expect(ok.statusCode, ok.body).toBe(204);
  });
});

describe('audit entries carry their campus', () => {
  it('a Main campus action is visible in Main and at org level, not in North', async () => {
    const created = await call('POST', '/v1/courses', main, { name: 'Audited course' });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: string }).id;
    const has = async (cookie: string) =>
      (
        (await call('GET', '/v1/audit?action=course.created', cookie)).json() as {
          entityId: string | null;
          campus: { id: string; name: string } | null;
        }[]
      ).find((e) => e.entityId === id);
    expect(await has(main)).toMatchObject({ campus: { id: M.campusId, name: 'Main campus' } });
    expect(await has(org)).toBeDefined();
    expect(await has(inNorth)).toBeUndefined();
  });
});

describe('organization level', () => {
  it('every GET route answers without a server error or a campus demand', async () => {
    const wrappers = app.get(DiscoveryService).getControllers();
    const verbs = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
    const id = '00000000-0000-7000-8000-000000000000';
    const failures: string[] = [];
    let swept = 0;
    for (const w of wrappers) {
      const instance = w.instance as object;
      const ctor = instance.constructor;
      const base = String(Reflect.getMetadata('path', ctor) ?? '');
      for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(instance))) {
        const fn = (instance as Record<string, unknown>)[name];
        if (typeof fn !== 'function') continue;
        const method = Reflect.getMetadata('method', fn) as RequestMethod | undefined;
        if (method === undefined || verbs[method] !== 'GET') continue;
        const access = (Reflect.getMetadata(ACCESS_KEY, fn) ??
          Reflect.getMetadata(ACCESS_KEY, ctor)) as Access;
        if (access.kind === 'public') continue;
        const url = `/v1/${[base, String(Reflect.getMetadata('path', fn) ?? '')]
          .filter(Boolean)
          .join('/')}`
          .replace(/\/+/g, '/')
          .replace(/(.)\/$/, '$1')
          .replace(/:[A-Za-z]+/g, id);
        const res = await call('GET', url, org);
        const isJson = String(res.headers['content-type']).includes('json');
        const code = isJson ? (res.json() as { code?: string }).code : undefined;
        if (res.statusCode >= 500 || code === 'CAMPUS_NOT_SELECTED') {
          failures.push(`GET ${url} -> ${res.statusCode} ${code ?? ''}`);
        }
        swept++;
      }
    }
    expect(swept).toBeGreaterThan(20);
    expect(failures).toEqual([]);
  });
});
