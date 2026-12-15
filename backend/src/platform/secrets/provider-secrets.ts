import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../audit/audit.js';
import type { Actor } from '../authz/actor.js';
import { SecretBox } from '../crypto/secretbox.js';
import type { Tx } from '../db/db.js';
import { iso } from '../db/iso.js';
import { AppError, invalid } from '../errors/app-error.js';

const NAME_RE = /^[a-z][a-z0-9_]{1,40}$/;
/** Shown in the dev logs and docs so nobody mistakes the fallback for a real key. */
export const DEV_KEY_LABEL =
  'DEV-ONLY provider secrets key derived in code (never used in production)';
const devKey = () =>
  createHash('sha256').update('edura-dev-only-provider-secrets-key-v1').digest().toString('base64');

export interface CredentialInfo {
  provider: string;
  keyName: string;
  /** Always true for a listed credential; a missing one is simply not listed. */
  set: true;
  /** Last 4 characters, only for values of 12+ characters (a short value would give away too much). */
  last4: string | null;
  setAt: string;
}

/**
 * Per-institution credentials for outside providers (payment gateway, SMS, WhatsApp, email).
 * AES-256-GCM under PROVIDER_SECRETS_KEY (base64, 32 bytes). Production without the key refuses to
 * store or read a credential (PROVIDER_SECRETS_NOT_CONFIGURED); development and tests fall back to
 * a fixed, clearly labelled dev key. The HTTP layer only ever calls `describe`/`set`/`remove`;
 * `reveal` is for the backend adapter that must send the credential to its provider.
 */
export class ProviderSecrets {
  private readonly box: SecretBox | null;
  /** true when the fallback dev key is in use. */
  readonly usingDevKey: boolean;

  constructor(env: { NODE_ENV: string; PROVIDER_SECRETS_KEY?: string }) {
    this.usingDevKey = !env.PROVIDER_SECRETS_KEY && env.NODE_ENV !== 'production';
    const key = env.PROVIDER_SECRETS_KEY ?? (this.usingDevKey ? devKey() : undefined);
    this.box = key ? new SecretBox(key) : null;
  }

  private sealer(): SecretBox {
    if (!this.box) throw new AppError('PROVIDER_SECRETS_NOT_CONFIGURED');
    return this.box;
  }

  private static check(provider: string, keyName: string) {
    if (!NAME_RE.test(provider)) throw invalid('provider', 'must be lower_snake_case');
    if (!NAME_RE.test(keyName)) throw invalid('keyName', 'must be lower_snake_case');
  }

  /** Stores (or replaces) one credential. Audited without the value. */
  async set(
    tx: Tx,
    actor: Actor,
    provider: string,
    keyName: string,
    value: string,
  ): Promise<CredentialInfo> {
    ProviderSecrets.check(provider, keyName);
    if (!value || value.length > 4096) throw invalid('value', 'must be 1 to 4096 characters');
    const sealed = this.sealer().encrypt(
      Buffer.from(value),
      `${actor.institutionId}:${provider}:${keyName}`,
    );
    const last4 = value.length >= 12 ? value.slice(-4) : '';
    const r = await tx.execute<{ set_at: Date | string }>(sql`
      insert into provider_credentials (institution_id, provider, key_name, ciphertext, last4, set_by)
      values (${actor.institutionId}, ${provider}, ${keyName}, ${sealed}, ${last4}, ${actor.userId})
      on conflict (institution_id, provider, key_name)
      do update set ciphertext = excluded.ciphertext, last4 = excluded.last4, set_by = excluded.set_by, set_at = now()
      returning set_at`);
    await recordAudit(tx, {
      institutionId: actor.institutionId,
      actorUserId: actor.userId,
      action: 'provider_credential.set',
      entityType: 'provider_credential',
      entityId: `${provider}/${keyName}`,
    });
    return {
      provider,
      keyName,
      set: true,
      last4: last4 || null,
      setAt: iso((r.rows[0] as { set_at: Date | string }).set_at),
    };
  }

  /** The plaintext, for the backend adapter only. Never pass the result to a response. */
  async reveal(
    tx: Tx,
    institutionId: string,
    provider: string,
    keyName: string,
  ): Promise<string | null> {
    ProviderSecrets.check(provider, keyName);
    const r = await tx.execute<{ ciphertext: string }>(
      sql`select ciphertext from provider_credentials where provider = ${provider} and key_name = ${keyName}`,
    );
    const row = r.rows[0];
    if (!row) return null;
    return this.sealer()
      .decrypt(row.ciphertext, `${institutionId}:${provider}:${keyName}`)
      .toString();
  }

  /** What the settings page may show: which credentials are set, and the last 4 characters. */
  async describe(tx: Tx, provider: string): Promise<CredentialInfo[]> {
    const r = await tx.execute<{ key_name: string; last4: string; set_at: Date | string }>(
      sql`select key_name, last4, set_at from provider_credentials where provider = ${provider} order by key_name`,
    );
    return r.rows.map((x) => ({
      provider,
      keyName: x.key_name,
      set: true as const,
      last4: x.last4 || null,
      setAt: iso(x.set_at),
    }));
  }

  async remove(tx: Tx, actor: Actor, provider: string, keyName: string): Promise<boolean> {
    ProviderSecrets.check(provider, keyName);
    const r = await tx.execute(
      sql`delete from provider_credentials where provider = ${provider} and key_name = ${keyName}`,
    );
    if (!r.rowCount) return false;
    await recordAudit(tx, {
      institutionId: actor.institutionId,
      actorUserId: actor.userId,
      action: 'provider_credential.removed',
      entityType: 'provider_credential',
      entityId: `${provider}/${keyName}`,
    });
    return true;
  }
}
