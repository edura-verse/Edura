import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { newApiKey } from './api-keys.js';

export const MAX_ACTIVE_KEYS = 10;

/** Serialises key and webhook creation per organization, so two requests cannot pass the cap together. */
const lock = (tx: Tx, institutionId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`integrations:${institutionId}`}, 0))`,
  );

/** API keys and webhooks, managed by the owner and institute admins (Enterprise). */
@Injectable()
export class IntegrationsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  listKeys(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{
            id: string;
            label: string;
            prefix: string;
            createdAt: string;
            lastUsedAt: string | null;
            revokedAt: string | null;
          }>(sql`
          select id, label, prefix, created_at as "createdAt", last_used_at as "lastUsedAt", revoked_at as "revokedAt"
          from api_keys order by revoked_at is not null, created_at desc`)
        ).rows,
    );
  }

  /** The key itself is returned here once and never again. */
  createKey(a: Actor, label: string) {
    return this.tenant(a, async (tx) => {
      await lock(tx, a.institutionId);
      const [n] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from api_keys where revoked_at is null`,
        )
      ).rows;
      if ((n?.n ?? 0) >= MAX_ACTIVE_KEYS) throw new AppError('INTEGRATION_LIMIT');
      const k = newApiKey();
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into api_keys (institution_id, label, key_hash, prefix, created_by)
          values (${a.institutionId}, ${label}, ${k.hash}, ${k.prefix}, ${a.userId}) returning id`)
      ).rows;
      const id = row?.id as string;
      await this.audit(tx, a, 'integrations.key_created', 'api_key', id, { label });
      return { id, key: k.key };
    });
  }

  revokeKey(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [row] = (
        await tx.execute<{ label: string }>(sql`
          update api_keys set revoked_at = coalesce(revoked_at, now()) where id = ${id} returning label`)
      ).rows;
      if (!row) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'integrations.key_revoked', 'api_key', id, { label: row.label });
    });
  }
}
