import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { type ApiScope, newApiKey } from './api-keys.js';
import { assertPublicUrl } from './ssrf.js';
import { emitEvent, originOf, secretAad, type WebhookEvent } from './webhooks.js';

export const MAX_ACTIVE_KEYS = 10;
export const MAX_WEBHOOKS = 5;

/** Serialises key and webhook creation per organization, so two requests cannot pass the cap together. */
const lock = (tx: Tx, institutionId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`integrations:${institutionId}`}, 0))`,
  );

/**
 * Holds integrations:manage through an organization-wide role (no campus on the assignment), as an
 * active user and member. A key reads, and a webhook reports, every campus, so a campus-scoped grant
 * is not enough to create one or to keep a key working (spec: Owner and Institute Administrator).
 */
export async function managesIntegrationsOrgWide(tx: Tx, userId: string): Promise<boolean> {
  const r = await tx.execute(sql`
    select 1 from memberships m
    join users u on u.id = m.user_id and u.status = 'active'
    join membership_roles mr on mr.membership_id = m.id and mr.campus_id is null
    join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
    where m.user_id = ${userId} and m.status = 'active' and rp.permission_key = 'integrations:manage'
    limit 1`);
  return r.rows.length > 0;
}

const assertOrgWide = async (tx: Tx, a: Actor) => {
  if (!(await managesIntegrationsOrgWide(tx, a.userId)))
    throw new AppError('AUTHZ_PERMISSION_DENIED', { reason: 'organization_wide_role_required' });
};

/** API keys and webhooks, managed by the owner and institute admins (Enterprise). */
@Injectable()
export class IntegrationsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
  ) {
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
            createdBy: string;
            createdAt: string;
            lastUsedAt: string | null;
            revokedAt: string | null;
            scopes: ApiScope[];
          }>(sql`
          select k.id, k.label, k.prefix, u.display_name as "createdBy", k.created_at as "createdAt",
            k.last_used_at as "lastUsedAt", k.revoked_at as "revokedAt", k.scopes
          from api_keys k join users u on u.id = k.created_by
          order by k.revoked_at is not null, k.created_at desc`)
        ).rows,
    );
  }

  /** The key itself is returned here once and never again. */
  createKey(a: Actor, label: string, scopes: ApiScope[]) {
    return this.tenant(a, async (tx) => {
      await assertOrgWide(tx, a);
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
          insert into api_keys (institution_id, label, key_hash, prefix, created_by, scopes)
          values (${a.institutionId}, ${label}, ${k.hash}, ${k.prefix}, ${a.userId},
            array[${inList(scopes)}]::text[]) returning id`)
      ).rows;
      const id = row?.id as string;
      await this.audit(tx, a, 'integrations.key_created', 'api_key', id, { label, scopes });
      return { id, key: k.key };
    });
  }

  /** Calls per list per day for one key, last 30 days (days in UTC, the database's date). */
  keyUsage(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [k] = (await tx.execute(sql`select 1 from api_keys where id = ${id}`)).rows;
      if (!k) throw new AppError('RESOURCE_NOT_FOUND');
      return (
        await tx.execute<{ day: string; endpoint: string; calls: number }>(sql`
          select day::text as day, endpoint, calls from api_key_usage
          where key_id = ${id} and day > current_date - 30
          order by day desc, endpoint`)
      ).rows;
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

  listWebhooks(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute(sql`
          select id, url, events, active, failures_in_row as "failuresInRow", created_at as "createdAt"
          from webhook_endpoints order by created_at`)
        ).rows,
    );
  }

  /** The signing secret is returned here once; Edura keeps it sealed. */
  async createWebhook(a: Actor, input: { url: string; events: WebhookEvent[] }) {
    await assertPublicUrl(input.url);
    return this.tenant(a, async (tx) => {
      await assertOrgWide(tx, a);
      await lock(tx, a.institutionId);
      const [n] = (
        await tx.execute<{ n: number }>(sql`select count(*)::int as n from webhook_endpoints`)
      ).rows;
      if ((n?.n ?? 0) >= MAX_WEBHOOKS) throw new AppError('INTEGRATION_LIMIT');
      const secret = `whsec_${randomBytes(24).toString('base64url')}`;
      const sealed = this.box.encrypt(Buffer.from(secret), secretAad(a.institutionId));
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into webhook_endpoints (institution_id, url, events, secret_sealed, created_by)
          values (${a.institutionId}, ${input.url}, array[${inList(input.events)}]::text[], ${sealed}, ${a.userId}) returning id`)
      ).rows;
      const id = row?.id as string;
      await this.audit(tx, a, 'integrations.webhook_saved', 'webhook', id, {
        origin: originOf(input.url),
      });
      return { id, secret };
    });
  }

  /** Resuming a paused webhook starts its failure count again. */
  async updateWebhook(
    a: Actor,
    id: string,
    input: { url?: string; events?: WebhookEvent[]; active?: boolean },
  ) {
    if (input.url !== undefined) await assertPublicUrl(input.url);
    return this.tenant(a, async (tx) => {
      await assertOrgWide(tx, a);
      const [row] = (
        await tx.execute<{ url: string }>(sql`
          update webhook_endpoints set
            url = coalesce(${input.url ?? null}, url),
            events = ${input.events ? sql`array[${inList(input.events)}]::text[]` : sql`events`},
            active = coalesce(${input.active ?? null}::boolean, active),
            failures_in_row = case when ${input.active ?? null}::boolean then 0 else failures_in_row end
          where id = ${id} returning url`)
      ).rows;
      if (!row) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'integrations.webhook_saved', 'webhook', id, {
        origin: originOf(row.url),
      });
    });
  }

  deleteWebhook(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [row] = (
        await tx.execute<{ url: string }>(
          sql`delete from webhook_endpoints where id = ${id} returning url`,
        )
      ).rows;
      if (!row) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'integrations.webhook_deleted', 'webhook', id, {
        origin: originOf(row.url),
      });
    });
  }

  deliveries(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      await this.endpoint(tx, id);
      return (
        await tx.execute(sql`
          select id, event, status, attempts, last_status_code as "lastStatusCode", last_error as "lastError",
            created_at as "createdAt"
          from webhook_deliveries where endpoint_id = ${id} order by created_at desc, id desc limit 50`)
      ).rows;
    });
  }

  /** Queues a `ping` for this webhook only, so the receiver can be tried without changing data. */
  sendTest(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [e] = (
        await tx.execute<{ active: boolean }>(
          sql`select active from webhook_endpoints where id = ${id}`,
        )
      ).rows;
      if (!e) throw new AppError('RESOURCE_NOT_FOUND');
      // A paused webhook sends nothing, so a test would only wait in the queue.
      if (!e.active) throw new AppError('RESOURCE_CONFLICT', { reason: 'paused' });
      await emitEvent(tx, a.institutionId, 'ping', { message: 'Test event from Edura' }, id);
    });
  }

  private async endpoint(tx: Tx, id: string) {
    const r = await tx.execute(sql`select 1 from webhook_endpoints where id = ${id}`);
    if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  }
}
