import { createHmac, randomBytes } from 'node:crypto';

// RFC 6238 TOTP (HMAC-SHA1, 30 s, 6 digits): ~20 lines of stdlib instead of a dependency.
const STEP_S = 30;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const newSecret = (): Buffer => randomBytes(20);

export function base32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export const stepAt = (ms: number): number => Math.floor(ms / 1000 / STEP_S);

export function totpAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(counter).digest();
  const o = (h[h.length - 1] as number) & 0xf;
  const bin = h.readUInt32BE(o) & 0x7fffffff;
  return String(bin % 1_000_000).padStart(6, '0');
}

/**
 * Accepts the current step +/- 1 (clock skew). Returns the matched step, or null.
 * Callers reject steps <= the last accepted step, which blocks replay of a code.
 */
export function verifyTotp(
  secret: Buffer,
  code: string,
  nowMs: number,
  lastStep = -1,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = stepAt(nowMs);
  for (const step of [now - 1, now, now + 1]) {
    if (step > lastStep && totpAt(secret, step) === code) return step;
  }
  return null;
}

export const otpauthUri = (secret: Buffer, account: string): string =>
  `otpauth://totp/Edura:${encodeURIComponent(account)}?secret=${base32(secret)}&issuer=Edura`;
