import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { assertPublicUrl } from './ssrf.js';
import { sign } from './webhook-sign.js';

/** Wait before attempts 2..6; the sixth failure marks the delivery failed. */
export const RETRY_DELAYS_S = [60, 300, 1800, 7200, 43200];
/** This many failures in a row pauses the endpoint and tells the person who added it. */
export const PAUSE_AFTER = 20;
const BATCH = 20;
const TIMEOUT_MS = 5000;
/** A claimed delivery is hidden this long; if the process dies mid-send it is retried after it. */
const LEASE = '2 minutes';

type Due = {
  id: string;
  endpoint_id: string;
  event: string;
  payload: unknown;
  attempts: number;
  url: string;
  secret_sealed: string;
};

/** The webhook endpoint secret is sealed to its organization (SecretBox AAD). */
export const secretAad = (institutionId: string) => `webhook:${institutionId}`;

/** Sends the webhook outbox (spec 2026-12-08 §6): signed POSTs, retries with backoff, SSRF-guarded. */
@Injectable()
export class WebhookWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(SecretBox) private readonly box: SecretBox,
  ) {}

  onApplicationBootstrap() {
    if (this.env.WEBHOOK_WORKER === 'on')
      this.timer = setInterval(() => void this.runOnce().catch(() => undefined), 10_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** One pass over every organization with deliveries due. Returns how many were attempted. */
  async runOnce(fetchImpl: typeof fetch = fetch): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const due = (
        await this.db.global((tx) =>
          tx.execute<{ o_institution_id: string; o_actor: string }>(
            sql`select * from webhook_due_institutions()`,
          ),
        )
      ).rows;
      let n = 0;
      for (const { o_institution_id: inst, o_actor: actor } of due)
        n += await this.forTenant(inst, actor, fetchImpl);
      return n;
    } finally {
      this.running = false;
    }
  }

  private async forTenant(inst: string, actor: string, fetchImpl: typeof fetch) {
    const ctx = { tenantId: inst, actorUserId: actor, campus: ALL_CAMPUSES };
    // Claim a batch in a short transaction (no HTTP while a connection is held).
    const batch = await this.db.withTenant(ctx, async (tx) => {
      const plan = await currentPlan(tx, inst);
      if (!plan.features.includes('integrations')) {
        await tx.execute(
          sql`update webhook_deliveries set status = 'skipped' where status = 'pending' and next_attempt_at <= now()`,
        );
        return [];
      }
      return (
        await tx.execute<Due>(sql`
          update webhook_deliveries d set next_attempt_at = now() + ${LEASE}::interval
          from webhook_endpoints e
          where e.id = d.endpoint_id and d.id in (
            select d2.id from webhook_deliveries d2 join webhook_endpoints e2 on e2.id = d2.endpoint_id
            where d2.status = 'pending' and d2.next_attempt_at <= now() and e2.active
            order by d2.next_attempt_at limit ${BATCH} for update of d2 skip locked)
          returning d.id, d.endpoint_id, d.event, d.payload, d.attempts, e.url, e.secret_sealed`)
      ).rows;
    });
    for (const d of batch) await this.send(ctx, d, fetchImpl);
    return batch.length;
  }

  private async send(ctx: Parameters<Db['withTenant']>[0], d: Due, fetchImpl: typeof fetch) {
    const body = JSON.stringify(d.payload);
    let code: number | null = null;
    let error: string | null = null;
    try {
      // ponytail: checked right before the request, but fetch resolves the name again, so a DNS
      // answer that flips in between (rebinding) is a small window. Upgrade: an undici dispatcher
      // whose connect.lookup returns the checked address (pinned-address dispatcher).
      await assertPublicUrl(d.url);
      const secret = this.box.decrypt(d.secret_sealed, secretAad(ctx.tenantId)).toString();
      const res = await fetchImpl(d.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Edura-Webhooks/1',
          'edura-signature': sign(secret, body, Math.floor(Date.now() / 1000)),
          'edura-event': d.event,
          'edura-delivery': d.id,
        },
        body,
      });
      await res.body?.cancel().catch(() => undefined);
      code = res.status;
      if (code < 200 || code >= 300) error = `HTTP ${code}`;
    } catch (e) {
      error = (e instanceof Error ? e.message : String(e)).slice(0, 300) || 'request failed';
      if ((e as { code?: string }).code === 'WEBHOOK_URL_NOT_ALLOWED')
        error = 'The webhook address is not allowed';
    }
    await this.db.withTenant(ctx, async (tx) => {
      if (!error) {
        await tx.execute(sql`
          update webhook_deliveries set status = 'sent', attempts = attempts + 1, last_status_code = ${code}, last_error = null
          where id = ${d.id}`);
        await tx.execute(
          sql`update webhook_endpoints set failures_in_row = 0 where id = ${d.endpoint_id}`,
        );
        return;
      }
      const attempts = d.attempts + 1;
      const delay = RETRY_DELAYS_S[attempts - 1];
      await tx.execute(sql`
        update webhook_deliveries set attempts = ${attempts}, last_status_code = ${code}, last_error = ${error},
          ${delay === undefined ? sql`status = 'failed'` : sql`next_attempt_at = now() + make_interval(secs => ${delay})`}
        where id = ${d.id}`);
      const [e] = (
        await tx.execute<{
          url: string;
          created_by: string;
          active: boolean;
          failures: number;
        }>(sql`
          update webhook_endpoints set failures_in_row = failures_in_row + 1 where id = ${d.endpoint_id}
          returning url, created_by, active, failures_in_row as failures`)
      ).rows;
      if (e?.active && e.failures >= PAUSE_AFTER) {
        await tx.execute(
          sql`update webhook_endpoints set active = false where id = ${d.endpoint_id}`,
        );
        await notifyUsers(tx, ctx.tenantId, [e.created_by], {
          kind: 'webhook_paused',
          title: 'A webhook was paused',
          body: `Edura paused ${e.url} after ${PAUSE_AFTER} failed deliveries in a row. Fix the receiver, then resume it in Integrations.`,
          link: '/admin/integrations',
          campusId: (
            await tx.execute<{ id: string }>(
              sql`select id from campuses order by created_at limit 1`,
            )
          ).rows[0]?.id,
        });
      }
    });
  }
}
