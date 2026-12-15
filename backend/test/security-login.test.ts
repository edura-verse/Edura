import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stepAt, totpAt } from '../src/modules/identity/application/totp.js';
import { SecurityService } from '../src/platform/security/security.service.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let sec: SecurityService;
const slept: number[] = [];
beforeAll(async () => {
  h = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'on' });
  sec = h.app.get(SecurityService);
  sec.sleep = async (ms) => {
    slept.push(ms);
  };
}, 120_000);
afterAll(() => h?.close());

const login = (ip: string, payload: Record<string, unknown>) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    },
    payload,
  });
const code = (r: { json: () => { code: string } }) => r.json().code;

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

describe('cooldown', () => {
  it('four wrong passwords make even the right one answer like a wrong one, until the wait ends', async () => {
    const email = h.A.ownerEmail;
    const ip = '203.0.113.200';
    for (let i = 0; i < 3; i++)
      expect((await login(ip, { email, password: 'wrong-one-1' })).statusCode).toBe(401);
    expect((await login(ip, { email, password: PASSWORD })).statusCode).toBe(200); // success clears the count

    for (let i = 0; i < 4; i++) await login(ip, { email, password: 'wrong-one-2' });
    const blocked = await login(ip, { email, password: PASSWORD });
    expect(blocked.statusCode).toBe(401);
    expect(code(blocked)).toBe('AUTH_INVALID_CREDENTIALS'); // the same answer as a wrong password

    const before = sec.score(`acct:${h.A.ownerUserId}`);
    await login(ip, { email, password: PASSWORD }); // a right password during the wait adds nothing
    expect(sec.score(`acct:${h.A.ownerUserId}`)).toBeCloseTo(before, 1);

    try {
      // The wait is over, but 35 points is a hot account: a browser it has never seen stays out.
      sec.now = () => Date.now() + 61_000;
      expect((await login(ip, { email, password: PASSWORD })).statusCode).toBe(401);
      // An hour later the score has decayed below hot.
      sec.now = () => Date.now() + 61 * 60_000;
      expect((await login(ip, { email, password: PASSWORD })).statusCode).toBe(200);
    } finally {
      sec.now = () => Date.now();
      sec.clearAccount(h.A.ownerUserId);
    }
  }, 120_000);

  it('an administrator reset ends the wait at once and the response keeps its shape', async () => {
    const k = await h.student(h.adminA);
    const ip = '203.0.113.201';
    const who = { school: h.A.slug, username: k.username };
    for (let i = 0; i < 4; i++) await login(ip, { ...who, password: 'wrong-one-3' });
    expect(code(await login(ip, { ...who, password: k.tempPassword }))).toBe(
      'AUTH_INVALID_CREDENTIALS',
    );

    const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
      username: string;
      membershipId: string;
    }[];
    const membershipId = rows.find((r) => r.username === k.username)?.membershipId;
    const reset = await h.ok<Record<string, unknown>>(
      h.call('POST', `/people/${membershipId}/reset-password`, h.adminA),
    );
    expect(Object.keys(reset)).toEqual(['tempPassword']); // no userId leaks to the client
    expect((await login(ip, { ...who, password: reset.tempPassword })).statusCode).toBe(200);
  }, 120_000);
});

describe('events from sign-in', () => {
  it('an unknown account heats only the network, a wrong password the account too', async () => {
    const ip = '203.0.113.202';
    await login(ip, { email: 'nobody-here@example.test', password: 'wrong-one-4' });
    expect(sec.score(`ip:${ip}`)).toBeCloseTo(2, 1);
    await login(ip, { email: h.B.ownerEmail, password: 'wrong-one-4' });
    expect(sec.score(`ip:${ip}`)).toBeCloseTo(2.1, 1);
    expect(sec.score(`acct:${h.B.ownerUserId}`)).toBeCloseTo(5, 1);
  });

  it('a wrong code after the right password heats the account by 8', async () => {
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', cookie));
    await h.ok(
      h.call('POST', '/auth/mfa/confirm', cookie, {
        code: totpAt(unbase32(secret), stepAt(Date.now())),
      }),
    );
    const ip = '203.0.113.203';
    const who = { school: h.A.slug, username: k.username, password: 'a brand new password' };
    expect(code(await login(ip, who))).toBe('AUTH_MFA_CODE_REQUIRED'); // asking for the code is not a failure
    expect(sec.score(`acct:${k.userId}`)).toBe(0);
    expect(code(await login(ip, { ...who, code: '000000' }))).toBe('AUTH_INVALID_CREDENTIALS');
    expect(sec.score(`acct:${k.userId}`)).toBeCloseTo(8, 1);
  }, 120_000);
});

describe('tarpit on sign-in', () => {
  it('holds a failed answer on a hot network and never a good one', async () => {
    const ip = '203.0.113.204';
    for (let i = 0; i < 15; i++) sec.ipEvent(ip, 'unknownAccount'); // 30 points: hot
    slept.length = 0;
    expect((await login(ip, { email: h.A.ownerEmail, password: 'wrong-one-5' })).statusCode).toBe(
      401,
    );
    expect(slept).toEqual([2000]);
    expect((await login(ip, { email: h.A.ownerEmail, password: PASSWORD })).statusCode).toBe(200);
    expect(slept).toEqual([2000]); // the success was not held
  }, 120_000);

  it('does not hold the "give me your code" step, which is not a failure', async () => {
    const ip = '203.0.113.205';
    for (let i = 0; i < 15; i++) sec.ipEvent(ip, 'unknownAccount');
    slept.length = 0;
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', cookie));
    await h.ok(
      h.call('POST', '/auth/mfa/confirm', cookie, {
        code: totpAt(unbase32(secret), stepAt(Date.now())),
      }),
    );
    const r = await login(ip, {
      school: h.A.slug,
      username: k.username,
      password: 'a brand new password',
    });
    expect(code(r)).toBe('AUTH_MFA_CODE_REQUIRED');
    expect(slept).toEqual([]);
  }, 120_000);
});
