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
    const argon = await hashPassword('a long enough password');
    // Measured against argon2 on the same machine: a fixed number of milliseconds fails on fast ones.
    const fastest = async (check: () => Promise<boolean>) => {
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        await check();
        best = Math.min(best, performance.now() - t);
      }
      return best;
    };
    const real = await fastest(() => verifyPassword(argon, 'a long enough password'));
    const temp = await fastest(() =>
      verifyPassword(h, 'abcd-efgh-jkmn', { key, mustChange: true }),
    );
    expect(temp).toBeGreaterThan(real / 2);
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
