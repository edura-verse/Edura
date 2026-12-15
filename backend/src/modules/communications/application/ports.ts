// The two things the hub borrows from the platform (Stage 1): the job queue and provider credentials.
// Thin wrappers so the rest of the module keeps its own small vocabulary.
import type { Actor } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, type Tx } from '../../../platform/db/db.js';
import { enqueueJob as platformEnqueue } from '../../../platform/jobs/queue.js';
import type { ProviderSecrets } from '../../../platform/secrets/provider-secrets.js';

export interface JobSpec {
  kind: string;
  payload: Record<string, unknown>;
  /** Default: now. */
  runAt?: Date;
  /** A second enqueue with the same key is ignored (the same job is already waiting). */
  idempotencyKey: string;
}

/** Writes the job in the caller's transaction (platform/jobs): it exists if and only if the change committed. */
export async function enqueueJob(tx: Tx, institutionId: string, job: JobSpec): Promise<void> {
  await platformEnqueue(tx, { institutionId }, job);
}

export interface SecretStatus {
  keyName: string;
  set: boolean;
  last4: string | null;
}

/** Per-institution provider credentials: never returned to a browser. */
export interface SecretsPort {
  get(
    tx: Tx,
    institutionId: string,
    provider: string,
    keyName: string,
  ): Promise<string | undefined>;
  put(
    tx: Tx,
    institutionId: string,
    provider: string,
    keyName: string,
    value: string,
    userId: string,
  ): Promise<void>;
  remove(
    tx: Tx,
    institutionId: string,
    provider: string,
    keyName: string,
    userId: string,
  ): Promise<void>;
  /** "set" and the last 4 characters, for every key of the provider that has a value. */
  status(tx: Tx, institutionId: string, provider: string): Promise<SecretStatus[]>;
}

/** platform/secrets (AES-256-GCM, audited without the value) behind the hub's port. */
export class PlatformSecrets implements SecretsPort {
  constructor(private readonly secrets: ProviderSecrets) {}
  async get(tx: Tx, institutionId: string, provider: string, keyName: string) {
    return (await this.secrets.reveal(tx, institutionId, provider, keyName)) ?? undefined;
  }
  async put(
    tx: Tx,
    institutionId: string,
    provider: string,
    keyName: string,
    value: string,
    userId: string,
  ) {
    await this.secrets.set(tx, actor(institutionId, userId), provider, keyName, value);
  }
  async remove(tx: Tx, institutionId: string, provider: string, keyName: string, userId: string) {
    await this.secrets.remove(tx, actor(institutionId, userId), provider, keyName);
  }
  async status(tx: Tx, _institutionId: string, provider: string) {
    return (await this.secrets.describe(tx, provider)).map((c) => ({
      keyName: c.keyName,
      set: true,
      last4: c.last4,
    }));
  }
}
const actor = (institutionId: string, userId: string): Actor => ({
  institutionId,
  userId,
  campus: ALL_CAMPUSES,
});
