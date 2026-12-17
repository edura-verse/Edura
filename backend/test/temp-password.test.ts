import { describe, expect, it } from 'vitest';
import {
  generateTempPassword,
  hashPassword,
  hashTempPassword,
  TEMP_HASH_PREFIX,
  verifyPassword,
} from '../src/modules/identity/application/password.js';

const key = Buffer.alloc(32, 7);

describe('temporary passwords with a keyed hash', () => {
  it('verify only while the password must still be changed, and only with the server key', async () => {
    const pw = generateTempPassword();
    const h = hashTempPassword(key, pw);
    expect(h.startsWith(TEMP_HASH_PREFIX)).toBe(true);
    expect(await verifyPassword(h, pw, { key, mustChange: true })).toBe(true);
    expect(await verifyPassword(h, pw, { key, mustChange: false })).toBe(false);
    expect(await verifyPassword(h, pw)).toBe(false);
    expect(await verifyPassword(h, 'wrong-password', { key, mustChange: true })).toBe(false);
    expect(await verifyPassword(h, pw, { key: Buffer.alloc(32, 8), mustChange: true })).toBe(false);
  });

  it('take as long as an argon2 check, so speed never shows an account still has its temporary password', async () => {
    const h = hashTempPassword(key, 'abcd-efgh-jkmn');
    const t = performance.now();
    await verifyPassword(h, 'abcd-efgh-jkmn', { key, mustChange: true });
    expect(performance.now() - t).toBeGreaterThan(30);
  });

  it('leave argon2 passwords working as before', async () => {
    const h = await hashPassword('a long enough password');
    expect(await verifyPassword(h, 'a long enough password', { key, mustChange: false })).toBe(
      true,
    );
    expect(await verifyPassword(h, 'not it at all')).toBe(false);
  });

  it('hash 4,000 temporary passwords in well under a second', () => {
    const t = performance.now();
    for (let i = 0; i < 4000; i++) hashTempPassword(key, generateTempPassword());
    expect(performance.now() - t).toBeLessThan(1000);
  });
});
