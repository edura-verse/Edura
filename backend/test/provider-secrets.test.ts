import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES, type Db } from '../src/platform/db/db.js';
import { DEV_KEY_LABEL, ProviderSecrets } from '../src/platform/secrets/provider-secrets.js';
import {
  assertFresh,
  assertSignature,
  constantTimeEqual,
  hmacSign,
  markWebhookProcessed,
  recordWebhookEvent,
  verifyHmac,
} from '../src/platform/webhooks/verify.js';
import { newDb, seedTenant, type Tenant } from './fixtures.js';

let db: Db;
let A: Tenant;
let B: Tenant;
const KEY = randomBytes(32).toString('base64');
const secrets = new ProviderSecrets({ NODE_ENV: 'test', PROVIDER_SECRETS_KEY: KEY });
const ctx = (t: Tenant) => ({
  tenantId: t.institutionId,
  actorUserId: t.ownerUserId,
  campus: ALL_CAMPUSES,
});
const actor = (t: Tenant) => ({
  institutionId: t.institutionId,
  userId: t.ownerUserId,
  campus: ALL_CAMPUSES,
});

beforeAll(async () => {
  db = newDb();
  A = await seedTenant(db, 'sec-a');
  B = await seedTenant(db, 'sec-b');
});
afterAll(async () => {
  await db.close();
});

describe('provider credentials', () => {
  const SECRET = 'sk_live_abcdef0123456789';

  it('stores ciphertext only, shows the last 4 characters, and reveals only to backend code', async () => {
    const info = await db.withTenant(ctx(A), (tx) =>
      secrets.set(tx, actor(A), 'safepay', 'api_key', SECRET),
    );
    expect(info).toMatchObject({
      provider: 'safepay',
      keyName: 'api_key',
      set: true,
      last4: '6789',
    });
    const stored = await db.withTenant(
      ctx(A),
      async (tx) =>
        (
          await tx.execute<{ ciphertext: string; last4: string }>(
            sql`select ciphertext, last4 from provider_credentials`,
          )
        ).rows[0],
    );
    expect(stored?.ciphertext).toMatch(/^v1\./);
    expect(stored?.ciphertext).not.toContain('abcdef');
    expect(JSON.stringify(stored)).not.toContain(SECRET);
    const shown = await db.withTenant(ctx(A), (tx) => secrets.describe(tx, 'safepay'));
    expect(shown).toHaveLength(1);
    expect(JSON.stringify(shown)).not.toContain(SECRET);
    expect(Object.keys(shown[0] ?? {}).sort()).toEqual([
      'keyName',
      'last4',
      'provider',
      'set',
      'setAt',
    ]);
    expect(
      await db.withTenant(ctx(A), (tx) =>
        secrets.reveal(tx, A.institutionId, 'safepay', 'api_key'),
      ),
    ).toBe(SECRET);
  });

  it('replaces a value in place and removes it', async () => {
    await db.withTenant(ctx(A), (tx) =>
      secrets.set(tx, actor(A), 'safepay', 'api_key', 'another-secret-value-9999'),
    );
    expect(
      await db.withTenant(ctx(A), (tx) =>
        secrets.reveal(tx, A.institutionId, 'safepay', 'api_key'),
      ),
    ).toBe('another-secret-value-9999');
    expect(
      (await db.withTenant(ctx(A), (tx) => secrets.describe(tx, 'safepay'))).map((x) => x.last4),
    ).toEqual(['9999']);
    expect(
      await db.withTenant(ctx(A), (tx) => secrets.remove(tx, actor(A), 'safepay', 'api_key')),
    ).toBe(true);
    expect(
      await db.withTenant(ctx(A), (tx) => secrets.remove(tx, actor(A), 'safepay', 'api_key')),
    ).toBe(false);
    expect(
      await db.withTenant(ctx(A), (tx) =>
        secrets.reveal(tx, A.institutionId, 'safepay', 'api_key'),
      ),
    ).toBeNull();
  });

  it('a short value shows no last characters at all', async () => {
    const i = await db.withTenant(ctx(A), (tx) =>
      secrets.set(tx, actor(A), 'sms', 'token', 'short123'),
    );
    expect(i.last4).toBeNull();
  });

  it('is invisible to another institute, and a copied ciphertext does not open', async () => {
    await db.withTenant(ctx(A), (tx) =>
      secrets.set(tx, actor(A), 'sms', 'api_key', 'aaaaaaaaaaaaaaaa-1234'),
    );
    expect(await db.withTenant(ctx(B), (tx) => secrets.describe(tx, 'sms'))).toEqual([]);
    expect(
      await db.withTenant(ctx(B), (tx) => secrets.reveal(tx, B.institutionId, 'sms', 'api_key')),
    ).toBeNull();
    // the ciphertext is bound to institute + provider + key name: moved to another name it fails
    await db.withPlatform({ actor: 'test', action: 'test.swap', reason: 'fixture' }, (tx) =>
      tx.execute(
        sql`update provider_credentials set key_name = 'secret_two' where institution_id = ${A.institutionId} and provider = 'sms' and key_name = 'api_key'`,
      ),
    );
    await expect(
      db.withTenant(ctx(A), (tx) => secrets.reveal(tx, A.institutionId, 'sms', 'secret_two')),
    ).rejects.toThrow();
  });

  it('writes an audit row without the value', async () => {
    await db.withTenant(ctx(A), (tx) =>
      secrets.set(tx, actor(A), 'whatsapp', 'token', 'wa-token-value-0000-1111'),
    );
    const rows = await db.withTenant(
      ctx(A),
      async (tx) =>
        (
          await tx.execute<{ action: string; meta: unknown; entity_id: string }>(
            sql`select action, meta, entity_id from audit_log where action like 'provider_credential.%'`,
          )
        ).rows,
    );
    expect(
      rows.some((r) => r.action === 'provider_credential.set' && r.entity_id === 'whatsapp/token'),
    ).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('wa-token-value');
  });

  it('validates names and sizes', async () => {
    await expect(
      db.withTenant(ctx(A), (tx) => secrets.set(tx, actor(A), 'Bad Name', 'k', 'v')),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      db.withTenant(ctx(A), (tx) => secrets.set(tx, actor(A), 'ok', 'k', '')),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      db.withTenant(ctx(A), (tx) => secrets.set(tx, actor(A), 'ok', 'k', 'x'.repeat(5000))),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('production without PROVIDER_SECRETS_KEY refuses; development falls back to a labelled dev key', async () => {
    const prod = new ProviderSecrets({ NODE_ENV: 'production' });
    expect(prod.usingDevKey).toBe(false);
    await expect(
      db.withTenant(ctx(A), (tx) => prod.set(tx, actor(A), 'xx', 'kk', 'value-value-value')),
    ).rejects.toMatchObject({ code: 'PROVIDER_SECRETS_NOT_CONFIGURED' });
    const dev = new ProviderSecrets({ NODE_ENV: 'development' });
    expect(dev.usingDevKey).toBe(true);
    expect(DEV_KEY_LABEL).toMatch(/DEV-ONLY/);
    await db.withTenant(ctx(A), (tx) =>
      dev.set(tx, actor(A), 'devprov', 'kk', 'dev-value-dev-value'),
    );
    // a value sealed with the dev key does not open with the production key
    await expect(
      db.withTenant(ctx(A), (tx) => secrets.reveal(tx, A.institutionId, 'devprov', 'kk')),
    ).rejects.toThrow();
    const real = new ProviderSecrets({ NODE_ENV: 'production', PROVIDER_SECRETS_KEY: KEY });
    expect(real.usingDevKey).toBe(false);
  });
});

describe('webhook helpers', () => {
  const body = '{"id":"evt_1","type":"payment.succeeded"}';

  it('verifies HMAC signatures in hex, base64 and with a prefix', () => {
    const hex = hmacSign('whsec', body);
    expect(verifyHmac('whsec', body, hex)).toBe(true);
    expect(verifyHmac('whsec', body, hex.toUpperCase())).toBe(false);
    expect(verifyHmac('whsec', `${body} `, hex)).toBe(false);
    expect(verifyHmac('other', body, hex)).toBe(false);
    expect(verifyHmac('whsec', body, undefined)).toBe(false);
    expect(verifyHmac('whsec', body, '')).toBe(false);
    const b64 = hmacSign('whsec', body, { encoding: 'base64', algorithm: 'sha512' });
    expect(verifyHmac('whsec', body, b64, { encoding: 'base64', algorithm: 'sha512' })).toBe(true);
    const pre = hmacSign('whsec', body, { prefix: 'sha256=' });
    expect(pre.startsWith('sha256=')).toBe(true);
    expect(verifyHmac('whsec', body, pre, { prefix: 'sha256=' })).toBe(true);
    expect(() => assertSignature('whsec', body, 'nope')).toThrowError(
      expect.objectContaining({ code: 'WEBHOOK_SIGNATURE_INVALID' }),
    );
    expect(() => assertSignature('whsec', body, hex)).not.toThrow();
  });

  it('compares in constant time and copes with different lengths', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual(Buffer.from('x'), 'x')).toBe(true);
  });

  it('refuses events outside the replay window, either direction', () => {
    const now = new Date('2026-12-14T10:00:00Z');
    const at = (d: number) => Math.floor(now.getTime() / 1000) + d;
    expect(() => assertFresh(at(0), { now })).not.toThrow();
    expect(() => assertFresh(at(-299), { now })).not.toThrow();
    expect(() => assertFresh(at(-301), { now })).toThrowError(
      expect.objectContaining({ code: 'WEBHOOK_TOO_OLD' }),
    );
    expect(() => assertFresh(at(301), { now })).toThrowError(
      expect.objectContaining({ code: 'WEBHOOK_TOO_OLD' }),
    );
    expect(() => assertFresh(at(-3000), { now, toleranceS: 3600 })).not.toThrow();
    expect(() => assertFresh(Number.NaN, { now })).toThrowError(
      expect.objectContaining({ code: 'WEBHOOK_TOO_OLD' }),
    );
  });

  it('records each provider event once, even when the same event arrives in parallel', async () => {
    const evt = `evt_${Date.now()}`;
    const rec = (t: Tenant, provider = 'safepay') =>
      db.withTenant(ctx(t), (tx) =>
        recordWebhookEvent(tx, {
          institutionId: t.institutionId,
          provider,
          eventId: evt,
          eventType: 'payment.succeeded',
          payload: { ok: true },
        }),
      );
    const results = await Promise.all([rec(A), rec(A), rec(A), rec(A)]);
    expect(results.filter((r) => r.first)).toHaveLength(1);
    expect(results.filter((r) => !r.first).every((r) => r.id === null)).toBe(true);
    expect((await rec(A)).first).toBe(false);
    expect((await rec(A, 'jazzcash')).first).toBe(true); // another provider, same id: a different event
    const first = results.find((r) => r.first);
    await db.withTenant(ctx(A), (tx) => markWebhookProcessed(tx, first?.id as string));
    const row = await db.withTenant(
      ctx(A),
      async (tx) =>
        (
          await tx.execute<{ done: boolean }>(
            sql`select processed_at is not null as done from provider_webhook_events where id = ${first?.id as string}`,
          )
        ).rows[0],
    );
    expect(row?.done).toBe(true);
    // a replay carrying another institute's tenant is still the same event
    expect((await rec(B)).first).toBe(false);
  });
});
