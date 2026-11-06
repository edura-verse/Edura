import { describe, expect, it } from 'vitest';
import { SecretBox } from './secretbox.js';

const key = Buffer.alloc(32, 7).toString('base64');
const box = new SecretBox(key);

describe('SecretBox', () => {
  it('round-trips and never stores plaintext', () => {
    const sealed = box.encrypt(Buffer.from('totp-secret'), 'user-1');
    expect(sealed).not.toContain('totp-secret');
    expect(box.decrypt(sealed, 'user-1').toString()).toBe('totp-secret');
  });

  it('is bound to its owner: a row swapped to another user fails to decrypt', () => {
    const sealed = box.encrypt(Buffer.from('s'), 'user-1');
    expect(() => box.decrypt(sealed, 'user-2')).toThrow();
  });

  it('detects tampering and wrong keys', () => {
    const sealed = box.encrypt(Buffer.from('s'), 'u');
    const raw = Buffer.from(sealed.slice(3), 'base64');
    raw[raw.length - 1] = (raw[raw.length - 1] as number) ^ 1;
    expect(() => box.decrypt(`v1.${raw.toString('base64')}`, 'u')).toThrow();
    expect(() =>
      new SecretBox(Buffer.alloc(32, 9).toString('base64')).decrypt(sealed, 'u'),
    ).toThrow();
  });

  it('rejects keys that are not 32 bytes and derives distinct purpose keys', () => {
    expect(() => new SecretBox(Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/);
    expect(box.derive('a').equals(box.derive('b'))).toBe(false);
    expect(box.derive('a').equals(box.derive('a'))).toBe(true);
  });
});
