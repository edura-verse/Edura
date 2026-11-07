import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** AES-256-GCM envelope for secrets at rest (MFA secrets, later provider credentials). */
export class SecretBox {
  private readonly key: Buffer;

  constructor(keyBase64: string) {
    this.key = Buffer.from(keyBase64, 'base64');
    if (this.key.length !== 32)
      throw new Error('APP_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  }

  /** `aad` binds the ciphertext to its owner (e.g. the user id) so rows cannot be swapped. */
  encrypt(plain: Buffer, aad: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from(aad));
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return `v1.${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}`;
  }

  decrypt(sealed: string, aad: string): Buffer {
    if (!sealed.startsWith('v1.')) throw new Error('unknown secret format');
    const raw = Buffer.from(sealed.slice(3), 'base64');
    const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
  }

  private piiBox?: SecretBox;

  /**
   * Personal contact data at rest (phones, addresses). Own HKDF subkey; bound to its institution
   * AND person, so a value copied into another tenant's or person's row can never be opened.
   */
  sealPii<T extends string | null | undefined>(v: T, institutionId: string, userId: string): T {
    if (v === null || v === undefined || v === '') return v;
    this.piiBox ??= new SecretBox(this.derive('pii:v1').toString('base64'));
    return this.piiBox.encrypt(Buffer.from(v), `${institutionId}:${userId}`) as T;
  }

  /** Opposite of sealPii. Rows written before encryption (no `v1.` prefix) are returned as-is. */
  openPii<T extends string | null | undefined>(v: T, institutionId: string, userId: string): T {
    if (!v?.startsWith('v1.')) return v;
    this.piiBox ??= new SecretBox(this.derive('pii:v1').toString('base64'));
    return this.piiBox.decrypt(v, `${institutionId}:${userId}`).toString() as T;
  }

  /** Purpose-specific key material (HKDF), so one master key never serves two purposes. */
  derive(purpose: string): Buffer {
    return Buffer.from(hkdfSync('sha256', this.key, Buffer.alloc(0), purpose, 32));
  }
}
