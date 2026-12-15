import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../src/modules/identity/application/sessions.service.js';
import { stepAt, totpAt } from '../src/modules/identity/application/totp.js';
import { SecurityService } from '../src/platform/security/security.service.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let sec: SecurityService;
beforeAll(async () => {
  h = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'on' });
  sec = h.app.get(SecurityService);
  sec.sleep = async () => undefined;
}, 120_000);
afterAll(() => h?.close());

const NEW_PASSWORD = 'a brand new password';
const login = (ip: string, payload: Record<string, unknown>, device?: string) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
      'x-forwarded-for': ip,
      ...(device ? { cookie: `edura_device=${device}` } : {}),
    },
    payload,
  });
type Res = Awaited<ReturnType<typeof login>>;
const deviceOf = (r: Res) => r.cookies.find((c) => c.name === 'edura_device')?.value ?? '';
const sessionOf = (r: Res) =>
  `edura_session=${r.cookies.find((c) => c.name === 'edura_session')?.value}`;
const code = (r: Res) => r.json().code as string;

/** A student who has already chosen their own password, so sign-in is a plain password + door. */
async function kid() {
  const k = await h.student(h.adminA);
  await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
  return { ...k, who: { school: h.A.slug, username: k.username, password: NEW_PASSWORD } };
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function unbase32(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '')) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
/** Turns on an authenticator for the signed-in person; returns the secret and the rotated cookie. */
async function enrol(cookie: string) {
  const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', cookie));
  const res = await h.call('POST', '/auth/mfa/confirm', cookie, {
    code: totpAt(unbase32(secret), stepAt(Date.now())),
  });
  expect(res.statusCode).toBe(200);
  return {
    secret: unbase32(secret),
    cookie: `edura_session=${res.cookies.find((c) => c.name === 'edura_session')?.value}`,
  };
}

describe('trusted devices', () => {
  it('sets the device cookie before the session cookie, keeps it, and reuses it on the next sign-in', async () => {
    const k = await kid();
    const first = await login('203.0.113.10', k.who);
    expect(first.statusCode).toBe(200);
    expect(first.cookies.map((c) => c.name)).toEqual(['edura_device', 'edura_session']);
    const dev = first.cookies[0];
    expect(dev?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(dev?.httpOnly).toBe(true);
    expect(dev?.sameSite).toBe('Lax');
    expect(dev?.path).toBe('/');
    expect(dev?.maxAge).toBe(400 * 24 * 60 * 60);
    const again = await login('203.0.113.10', k.who, deviceOf(first));
    expect(deviceOf(again)).toBe(deviceOf(first));
  }, 120_000);

  it('a wrong password, or a sign-in that still needs its code, hands out no device cookie', async () => {
    const k = await kid();
    const wrong = await login('203.0.113.11', { ...k.who, password: 'wrong-one-1' });
    expect(wrong.cookies.length).toBe(0);
    await enrol(sessionOf(await login('203.0.113.11', k.who)));
    const half = await login('203.0.113.12', k.who);
    expect(code(half)).toBe('AUTH_MFA_CODE_REQUIRED');
    expect(half.cookies.length).toBe(0);
  }, 120_000);

  it('a trusted device skips an account cooldown; an unknown one cannot', async () => {
    const k = await kid();
    const ip = '203.0.113.13';
    const dev = deviceOf(await login(ip, k.who));
    for (let i = 0; i < 4; i++) await login(ip, { ...k.who, password: 'wrong-one-2' });
    expect(code(await login(ip, k.who))).toBe('AUTH_INVALID_CREDENTIALS'); // unknown device: cooling
    const ok = await login(ip, k.who, dev); // known device: the right password gets in
    expect(ok.statusCode).toBe(200);
    expect(await login(ip, k.who).then(code)).not.toBe('AUTH_INVALID_CREDENTIALS'); // and the wait is over
  }, 120_000);

  it('a lock is never bypassed, trusted device or not', async () => {
    const k = await kid();
    const ip = '203.0.113.14';
    const dev = deviceOf(await login(ip, k.who));
    sec.lockAccount(k.userId);
    const refused = await login(ip, k.who, dev);
    expect(refused.statusCode).toBe(401);
    expect(code(refused)).toBe('AUTH_INVALID_CREDENTIALS');
  }, 120_000);

  it('an unknown device is refused on a hot account (with the wrong-password answer), a known one is not', async () => {
    const k = await kid();
    const ip = '203.0.113.15';
    const dev = deviceOf(await login(ip, k.who));
    for (let i = 0; i < 6; i++) sec.loginFailed(ip, k.userId, 'password'); // 30 points: hot
    expect(sec.tier(`acct:${k.userId}`)).toBe('hot');
    const stranger = await login(ip, k.who);
    expect(stranger.statusCode).toBe(401);
    expect(code(stranger)).toBe('AUTH_INVALID_CREDENTIALS'); // never a different answer for a right password
    expect((await login(ip, k.who, dev)).statusCode).toBe(200);
  }, 120_000);

  it('a device that keeps failing loses its bypass', async () => {
    const k = await kid();
    const ip = '203.0.113.16';
    const dev = deviceOf(await login(ip, k.who));
    for (let i = 0; i < 6; i++) await login(ip, { ...k.who, password: 'wrong-one-3' }, dev);
    expect((await login(ip, k.who, dev)).statusCode).toBe(401);
  }, 120_000);

  it('only a later device writes an audit entry; a person first device does not', async () => {
    const k = await kid();
    const count = async () =>
      (
        await h.db.withPlatform({ actor: 'test', action: 'test.read', reason: 'count' }, (tx) =>
          tx.execute<{ n: number }>(
            sql`select count(*)::int as n from audit_log where actor_user_id = ${k.userId} and action = 'auth.new_device'`,
          ),
        )
      ).rows[0]?.n;
    expect(await count()).toBe(0); // signing in with the temporary password was the first device
    await login('203.0.113.17', k.who); // no cookie: another device
    expect(await count()).toBe(1);
    await login('203.0.113.17', k.who);
    expect(await count()).toBe(2);
  }, 120_000);

  it('an administrator reset forgets the person trusted devices and the heat', async () => {
    const k = await kid();
    const ip = '203.0.113.18';
    const dev = deviceOf(await login(ip, k.who));
    for (let i = 0; i < 6; i++) sec.loginFailed(ip, k.userId, 'password');
    const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
      username: string;
      membershipId: string;
    }[];
    const membershipId = rows.find((r) => r.username === k.username)?.membershipId;
    const reset = await h.ok<{ tempPassword: string }>(
      h.call('POST', `/people/${membershipId}/reset-password`, h.adminA),
    );
    expect(sec.tier(`acct:${k.userId}`)).toBe('cold');
    const next = await login(ip, { ...k.who, password: reset.tempPassword }, dev);
    expect(next.statusCode).toBe(200);
    expect(deviceOf(next)).not.toBe(dev); // the old device is no longer known: a new cookie
  }, 120_000);
});

describe('step-up', () => {
  const ageStepUp = (cookie: string, minutes: number | null) =>
    h.db.withPlatform({ actor: 'test', action: 'test.age', reason: 'age step-up' }, (tx) =>
      tx.execute(
        minutes === null
          ? sql`update sessions set step_up_at = null where token_hash = ${hashToken(cookie.split('=')[1] as string)}`
          : sql`update sessions set step_up_at = now() - ${`${minutes} minutes`}::interval where token_hash = ${hashToken(cookie.split('=')[1] as string)}`,
      ),
    );
  const stepUp = (cookie: string, payload: Record<string, unknown>) =>
    h.call('POST', '/auth/step-up', cookie, payload);

  async function resetTarget() {
    const k = await h.student(h.adminA);
    const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
      username: string;
      membershipId: string;
    }[];
    return rows.find((r) => r.username === k.username)?.membershipId as string;
  }

  it('a fresh sign-in may do a marked action; an old one is asked to confirm the password first', async () => {
    const owner = sessionOf(
      await login('203.0.113.20', { email: h.A.ownerEmail, password: PASSWORD }),
    );
    const id = await resetTarget();
    await h.ok(h.call('POST', `/people/${id}/reset-password`, owner));

    await ageStepUp(owner, 11);
    const refused = await h.call('POST', `/people/${id}/reset-password`, owner);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe('AUTH_STEP_UP_REQUIRED');

    expect((await stepUp(owner, { password: 'not the password' })).statusCode).toBe(400);
    expect((await stepUp(owner, { password: 'not the password' })).json().code).toBe(
      'AUTH_STEP_UP_FAILED',
    );
    expect(sec.score(`acct:${h.A.ownerUserId}`)).toBeGreaterThan(0); // failures heat the account
    expect((await stepUp(owner, { password: PASSWORD })).statusCode).toBe(204);
    await h.ok(h.call('POST', `/people/${id}/reset-password`, owner));
  }, 120_000);

  it('a session that never confirmed its password is asked too', async () => {
    const owner = sessionOf(
      await login('203.0.113.21', { email: h.A.ownerEmail, password: PASSWORD }),
    );
    await ageStepUp(owner, null);
    const id = await resetTarget();
    expect((await h.call('POST', `/people/${id}/reset-password`, owner)).json().code).toBe(
      'AUTH_STEP_UP_REQUIRED',
    );
  }, 120_000);

  it('a person with an authenticator must give the code too', async () => {
    const k = await kid();
    const { secret, cookie } = await enrol(sessionOf(await login('203.0.113.22', k.who)));
    expect((await stepUp(cookie, { password: NEW_PASSWORD })).json().code).toBe(
      'AUTH_STEP_UP_FAILED',
    );
    // the same step may not be used twice, so wait for the next 30 s step
    const next = totpAt(secret, stepAt(Date.now()) + 1);
    expect((await stepUp(cookie, { password: NEW_PASSWORD, code: next })).statusCode).toBe(204);
  }, 120_000);

  it('is limited: too many wrong tries answer RATE_LIMITED, and it never answers 401', async () => {
    const owner = sessionOf(
      await login('203.0.113.23', { email: h.B.ownerEmail, password: PASSWORD }),
    );
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++)
      statuses.push((await stepUp(owner, { password: 'nope' })).statusCode);
    expect(statuses).toContain(429);
    expect(statuses).not.toContain(401);
  }, 120_000);

  it('the marked routes are the ones the design lists', async () => {
    const owner = sessionOf(
      await login('203.0.113.24', { email: h.A.ownerEmail, password: PASSWORD }),
    );
    await ageStepUp(owner, 11);
    const id = '00000000-0000-4000-8000-000000000001';
    const marked: [string, string, unknown?][] = [
      ['POST', `/members/${id}/roles`, { roleId: id }],
      ['DELETE', `/members/${id}/roles/${id}`],
      ['POST', '/members/role-templates/teacher'],
      ['POST', '/roles', { name: 'Helper', permissions: [] }],
      ['POST', `/people/${id}/reset-password`],
      ['POST', '/org/payment-details', {}],
      ['PATCH', `/org/payment-details/${id}`, {}],
      ['DELETE', `/org/payment-details/${id}`],
      ['POST', `/org/payment-details/${id}/default`],
      ['PUT', `/org/institutes/${id}/payment-detail`, { detailId: null }],
      ['POST', `/org/institutes/${id}/admins`, { name: 'Some One', email: 'x@example.test' }],
      ['DELETE', `/org/institutes/${id}/admins/${id}`],
      ['POST', '/org/super-admins', { userId: id }],
      ['DELETE', `/org/super-admins/${id}`],
      ['POST', '/fees/vouchers/delete', { ids: [id] }],
    ];
    for (const [method, url, body] of marked) {
      const r = await h.call(method as 'POST', url, owner, body);
      expect(r.json().code, `${method} ${url}`).toBe('AUTH_STEP_UP_REQUIRED');
    }
    // not marked: a plain read, a key creation and the single voucher delete
    expect((await h.call('GET', '/members', owner)).statusCode).toBe(200);
  }, 120_000);

  it('rotating the session after enrolling counts as having confirmed', async () => {
    const k = await kid();
    const first = sessionOf(await login('203.0.113.25', k.who));
    await ageStepUp(first, 30);
    const { cookie } = await enrol(first);
    const row = (
      await h.db.withPlatform({ actor: 'test', action: 'test.read', reason: 'step_up_at' }, (tx) =>
        tx.execute<{ fresh: boolean }>(
          sql`select (step_up_at > now() - interval '1 minute') as fresh from sessions where token_hash = ${hashToken(cookie.split('=')[1] as string)}`,
        ),
      )
    ).rows[0];
    expect(row?.fresh).toBe(true);
  }, 120_000);
});
