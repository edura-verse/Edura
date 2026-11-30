import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ipKey } from '../src/platform/http/rate-limit.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// Security audit N3 (ipv6-full-address-rate-limit-key): every address in one IPv6 /64 had a fresh
// per-IP budget, so one client could guess passwords and sign up without limit.
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness({ TRUSTED_PROXIES: '127.0.0.1' });
}, 120_000);
afterAll(async () => h?.close());

const post = (url: string, xff: string, payload: object) =>
  h.app.inject({
    method: 'POST',
    url,
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
      'x-forwarded-for': xff,
    },
    payload,
  });

it('ipKey: IPv6 by /64, IPv4 as is', () => {
  expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
  expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(ipKey('2001:db8:aa:1::1')).toBe('2001:db8:aa:1::/64');
  expect(ipKey('2001:0DB8:00aa:0001:ffff:1:2:3')).toBe('2001:db8:aa:1::/64');
  expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(ipKey('::1')).toBe('0:0:0:0::/64');
  expect(ipKey('64:ff9b:1:2:3:4:1.2.3.4')).toBe('64:ff9b:1:2::/64');
  expect(ipKey('2001:db8:aa:1::1%eth0')).toBe('2001:db8:aa:1::/64');
  expect(ipKey('unknown')).toBe('unknown');
});

describe('one /64 shares one budget', () => {
  it('sign-in guesses from rotating addresses hit the limit by the 11th', async () => {
    const codes: number[] = [];
    for (let i = 0x100; i < 0x100 + 11; i++)
      codes.push(
        (
          await post('/v1/auth/login', `2001:db8:aa:1::${i.toString(16)}`, {
            email: h.B.ownerEmail,
            password: 'nope-nope-nope',
          })
        ).statusCode,
      );
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  }, 120_000);

  it('sign-ups from rotating addresses hit the limit by the 6th', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 6; i++)
      codes.push(
        (
          await post('/v1/signup', `2001:db8:bb:1::${(i + 16).toString(16)}`, {
            organizationName: `N3 Org ${i}`,
            type: 'school',
            schoolCode: `n3-org-${i}`,
            adminName: 'N3 Admin',
            email: `n3-${i}@example.test`,
            password: 'n3-long-password-x',
            students: 10,
            teachers: 2,
          })
        ).statusCode,
      );
    expect(codes.slice(0, 5).every((c) => c === 201)).toBe(true);
    expect(codes[5]).toBe(429);
  }, 120_000);

  it('one account has a ceiling across networks too', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 51; i++)
      codes.push(
        (
          await post('/v1/auth/login', `2001:db8:${(0x1000 + i).toString(16)}::1`, {
            email: h.A.ownerEmail,
            password: 'nope-nope-nope',
          })
        ).statusCode,
      );
    expect(codes.slice(0, 50).every((c) => c === 401)).toBe(true);
    expect(codes[50]).toBe(429);
    // Another account is not affected.
    expect(
      (
        await post('/v1/auth/login', '2001:db8:ffff::1', {
          email: h.B.ownerEmail,
          password: PASSWORD,
        })
      ).statusCode,
    ).not.toBe(429);
  }, 180_000);
});
