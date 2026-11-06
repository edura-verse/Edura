import { describe, expect, it } from 'vitest';
import { assertPasswordPolicy, hashPassword, verifyPassword } from './password.js';

describe('password policy and hashing', () => {
  it('requires 10 to 256 characters and not the email', () => {
    expect(() => assertPasswordPolicy('short')).toThrow(/10/);
    expect(() => assertPasswordPolicy('x'.repeat(257))).toThrow(/256/);
    expect(() => assertPasswordPolicy('person@example.test', 'Person@Example.test')).toThrow(
      /email/,
    );
    expect(() => assertPasswordPolicy('correct horse battery staple')).not.toThrow();
  });

  it('hashes with argon2id, salted, and verifies', async () => {
    const h1 = await hashPassword('correct horse battery staple');
    const h2 = await hashPassword('correct horse battery staple');
    expect(h1).toMatch(/^\$argon2id\$/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword(h1, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(h1, 'wrong')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });
});
