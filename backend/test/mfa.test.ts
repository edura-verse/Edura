import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { stepAt, totpAt } from '../src/modules/identity/application/totp.js';
import { mfaFactors } from '../src/modules/identity/infrastructure/schema.js';
import type { Db } from '../src/platform/db/db.js';
import { newDb, PASSWORD, seedTenant, type Tenant, testEnv } from './fixtures.js';

const ORIGIN = { origin: 'http://localhost:3000' };
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const fromBase32 = (s: string): Buffer => {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};

let app: NestFastifyApplication;
let db: Db;
let T: Tenant;

beforeAll(async () => {
  app = await createApp(testEnv());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  db = newDb();
  T = await seedTenant(db, 'mfa', { keepMfa: true });
});
afterAll(async () => {
  await db.close();
  await closeApp(app);
});

const login = async (extra: Record<string, unknown> = {}) => {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: { ...ORIGIN, 'content-type': 'application/json' },
    payload: { email: T.ownerEmail, password: PASSWORD, ...extra },
  });
  const c = res.cookies.find((x) => x.name === 'edura_session');
  return { res, cookie: c ? `edura_session=${c.value}` : '' };
};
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
const get = (url: string, cookie: string) =>
  app.inject({ method: 'GET', url, headers: { cookie } });

describe('MFA (owners require it)', () => {
  let secret: Buffer;
  let recovery: string[];

  it('an owner without MFA can sign in but only reach enrolment, not tenant routes', async () => {
    const { cookie } = await login();
    expect((await get('/v1/roles', cookie)).statusCode).toBe(403);
    expect((await get('/v1/roles', cookie)).json().code).toBe('AUTH_MFA_VERIFICATION_REQUIRED');
    const me = (await get('/v1/auth/me', cookie)).json();
    expect(me).toMatchObject({ mfaRequired: true, mfaVerified: false });

    const setup = await post('/v1/auth/mfa/setup', cookie);
    expect(setup.statusCode).toBe(200);
    expect(setup.json().otpauthUri).toMatch(/^otpauth:\/\/totp\/Edura:/);
    secret = fromBase32(setup.json().secret);

    const wrong = await post('/v1/auth/mfa/confirm', cookie, { code: '000000' });
    expect(wrong.statusCode).toBe(401);
    expect((await get('/v1/roles', cookie)).statusCode).toBe(403);

    const ok = await post('/v1/auth/mfa/confirm', cookie, {
      code: totpAt(secret, stepAt(Date.now())),
    });
    expect(ok.statusCode).toBe(200);
    recovery = ok.json().recoveryCodes;
    expect(recovery).toHaveLength(10);
    expect(recovery.every((c: string) => /^[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{5}$/.test(c))).toBe(
      true,
    );

    // Privilege change rotates the session: the old token dies, a fresh verified one is issued.
    expect((await get('/v1/roles', cookie)).statusCode).toBe(401);
    const fresh = `edura_session=${ok.cookies.find((c) => c.name === 'edura_session')?.value}`;
    expect(fresh).not.toBe(cookie);
    expect((await get('/v1/roles', fresh)).statusCode).toBe(200);
    expect((await post('/v1/auth/mfa/setup', fresh)).statusCode).toBe(409); // cannot re-enrol silently
  });

  it('stores the secret encrypted', async () => {
    const [f] = await db.global((tx) =>
      tx.select().from(mfaFactors).where(eq(mfaFactors.userId, T.ownerUserId)),
    );
    expect(f?.secretEnc.startsWith('v1.')).toBe(true);
    expect(f?.secretEnc).not.toContain(secret.toString('base64'));
  });

  it('login now demands a code; wrong codes look like wrong passwords', async () => {
    const none = await login();
    expect(none.res.statusCode).toBe(401);
    expect(none.res.json().code).toBe('AUTH_MFA_CODE_REQUIRED');
    expect(none.cookie).toBe('');
    const bad = await login({ code: '123456' });
    expect(bad.res.statusCode).toBe(401);
    expect(bad.res.json().code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('never asks for a code when the password or the door is wrong', async () => {
    const wrongPw = await login({ password: 'not the password at all' });
    expect(wrongPw.res.json().code).toBe('AUTH_INVALID_CREDENTIALS');
    const wrongDoor = await login({ door: 'teacher' });
    expect(wrongDoor.res.statusCode).toBe(403);
    expect(wrongDoor.res.json().code).toBe('AUTH_WRONG_SIGN_IN_DOOR');
    expect(wrongDoor.cookie).toBe('');
  });

  it('accepts a valid TOTP once; the same code cannot be replayed', async () => {
    const code = totpAt(secret, stepAt(Date.now()) + 1); // later step than the one used at enrolment
    const first = await login({ code });
    expect(first.res.statusCode).toBe(200);
    expect((await get('/v1/roles', first.cookie)).statusCode).toBe(200);
    const replay = await login({ code });
    expect(replay.res.statusCode).toBe(401);
  });

  it('recovery codes work exactly once', async () => {
    const code = recovery[0] as string;
    const first = await login({ recoveryCode: code });
    expect(first.res.statusCode).toBe(200);
    expect((await get('/v1/roles', first.cookie)).statusCode).toBe(200);
    expect((await login({ recoveryCode: code })).res.statusCode).toBe(401);
    expect((await login({ recoveryCode: 'AAAAA-AAAAA' })).res.statusCode).toBe(401);
  });
});
