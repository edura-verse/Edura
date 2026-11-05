import { describe, expect, it } from 'vitest';
import { base32, totpAt, verifyTotp } from './totp.js';

// RFC 6238 Appendix B test vector: secret "12345678901234567890", T=59s => 94287082 (8 digits) => 287082 (6)
const rfcSecret = Buffer.from('12345678901234567890');

describe('totp', () => {
  it('matches the RFC 6238 vector', () => {
    expect(totpAt(rfcSecret, Math.floor(59 / 30))).toBe('287082');
  });

  it('base32 matches the RFC 4648 vector', () => {
    expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  });

  it('accepts +/-1 step, rejects further skew and replay', () => {
    const now = 1_000_000_000_000;
    const step = Math.floor(now / 1000 / 30);
    expect(verifyTotp(rfcSecret, totpAt(rfcSecret, step), now)).toBe(step);
    expect(verifyTotp(rfcSecret, totpAt(rfcSecret, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(rfcSecret, totpAt(rfcSecret, step + 2), now)).toBeNull();
    expect(verifyTotp(rfcSecret, totpAt(rfcSecret, step), now, step)).toBeNull(); // replay
    expect(verifyTotp(rfcSecret, 'abcdef', now)).toBeNull();
  });
});
