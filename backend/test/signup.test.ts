import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { institutions } from '../src/modules/tenancy/infrastructure/schema.js';
import { auditLog } from '../src/platform/audit/schema.js';
import { PERMISSIONS } from '../src/platform/authz/permissions.js';
import { roles } from '../src/platform/authz/schema.js';
import { Db } from '../src/platform/db/db.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import { newDb, PASSWORD, testEnv } from './fixtures.js';

let app: NestFastifyApplication;
let db: Db;
const ORIGIN = { origin: 'http://localhost:3000' };
const rand = () => randomBytes(4).toString('hex');

beforeAll(async () => {
  app = await createApp(testEnv());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  db = newDb();
});
// Each test starts with a fresh per-IP sign-up allowance (inject always uses this IP).
beforeEach(() => app.get(RateLimits).signupIp.reset('127.0.0.1'));
afterAll(async () => {
  await db.close();
  await closeApp(app);
});

const body = (over: Record<string, unknown> = {}) => {
  const id = rand();
  return {
    organizationName: `Test School ${id}`,
    type: 'school',
    schoolCode: `school-${id}`,
    adminName: 'Test Admin',
    email: `admin-${id}@example.test`,
    password: PASSWORD,
    ...over,
  };
};
const signup = (payload: unknown, target: NestFastifyApplication = app) =>
  target.inject({
    method: 'POST',
    url: '/v1/signup',
    headers: { ...ORIGIN, 'content-type': 'application/json' },
    payload: payload as object,
  });

describe('organization sign-up', () => {
  it('creates the organization and administrator and signs them in', async () => {
    const b = body();
    const res = await signup(b);
    expect(res.statusCode).toBe(201);
    expect(res.json().active.slug).toBe(b.schoolCode);
    const cookie = res.cookies.find((c) => c.name === 'edura_session');
    expect(cookie?.httpOnly).toBe(true);

    const me = await app.inject({
      url: '/v1/auth/me',
      headers: { cookie: `edura_session=${cookie?.value}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      institutionSlug: b.schoolCode,
      mfaRequired: true, // administrators must set up two-step verification
      mfaVerified: false,
    });
    expect(me.json().permissions).toEqual([...PERMISSIONS].sort());

    // Active immediately, Owner role requires MFA, and sign-up is audited in the tenant log.
    await db.withPlatform({ actor: 'test', action: 'test.read', reason: 'assert' }, async (tx) => {
      const [inst] = await tx
        .select()
        .from(institutions)
        .where(eq(institutions.slug, b.schoolCode));
      expect(inst?.status).toBe('active');
      expect(inst?.type).toBe('school');
      // (no ORDER BY: look the role up by key, not by position)
      const owner = (
        await tx
          .select()
          .from(roles)
          .where(eq(roles.institutionId, inst?.id ?? ''))
      ).find((r) => r.key === 'owner');
      expect(owner).toMatchObject({ key: 'owner', requiresMfa: true });
      const audit = await tx
        .select()
        .from(auditLog)
        .where(eq(auditLog.institutionId, inst?.id ?? ''));
      expect(audit.map((a) => a.action)).toContain('institution.signed_up');
    });
  });

  it('refuses a taken email or school code and leaves nothing half-created', async () => {
    const first = body();
    expect((await signup(first)).statusCode).toBe(201);

    const sameEmail = await signup(body({ email: first.email }));
    expect(sameEmail.statusCode).toBe(409);
    expect(sameEmail.json().code).toBe('SIGNUP_EMAIL_UNAVAILABLE');

    const sameCode = await signup(body({ schoolCode: first.schoolCode }));
    expect(sameCode.statusCode).toBe(409);
    expect(sameCode.json().code).toBe('SIGNUP_CODE_UNAVAILABLE');

    await db.withPlatform({ actor: 'test', action: 'test.read', reason: 'assert' }, async (tx) => {
      expect(
        await tx.select().from(institutions).where(eq(institutions.slug, first.schoolCode)),
      ).toHaveLength(1);
      expect(await tx.select().from(users).where(eq(users.email, first.email))).toHaveLength(1);
    });
  });

  it('treats the email case-insensitively', async () => {
    const first = body();
    expect((await signup(first)).statusCode).toBe(201);
    const res = await signup(body({ email: first.email.toUpperCase() }));
    expect(res.json().code).toBe('SIGNUP_EMAIL_UNAVAILABLE');
  });

  it.each([
    ['a reserved school code', { schoolCode: 'platform' }],
    ['a malformed school code', { schoolCode: 'Bad Code!' }],
    ['a too-short school code', { schoolCode: 'ab' }],
    ['a short password', { password: 'short' }],
    [
      'a password equal to the email',
      { email: 'same.password@example.test', password: 'same.password@example.test' },
    ],
    ['an invalid email', { email: 'not-an-email' }],
    ['an unknown organization type', { type: 'bank' }],
    ['a missing name', { organizationName: '' }],
  ])('rejects %s', async (_label, over) => {
    const res = await signup(body(over));
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_FAILED');
  });

  it('refuses a cross-site request origin', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/signup',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      payload: body(),
    });
    expect(res.statusCode).toBe(403);
  });

  it('limits sign-ups per IP', async () => {
    const other = await createApp(testEnv());
    await other.init();
    await other.getHttpAdapter().getInstance().ready();
    try {
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await signup(body(), other)).statusCode);
      expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
    } finally {
      await closeApp(other);
    }
  });
});

describe('sign-up database function', () => {
  const runtime = () => new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });

  it('is the only way the runtime role can create an institution', async () => {
    const c = runtime();
    await c.connect();
    try {
      await expect(
        c.query("insert into institutions (slug, legal_name) values ('direct-insert-x', 'x')"),
      ).rejects.toMatchObject({ code: '42501' }); // permission denied
    } finally {
      await c.end();
    }
  });

  it('does not leave a tenant context behind in the caller transaction', async () => {
    const c = runtime();
    await c.connect();
    try {
      await c.query('begin');
      const id = rand();
      await c.query('select * from signup_institution($1,$2,$3,$4,$5,$6,$7::text[],$8::text[])', [
        `ctx-${id}`,
        'Ctx School',
        'school',
        `ctx-${id}@example.test`,
        'Ctx',
        'hash',
        ['audit:read'],
        ['courses:read'],
      ]);
      const r = await c.query("select current_setting('app.tenant_id', true) as t");
      expect(r.rows[0].t).toBe('');
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });
});
