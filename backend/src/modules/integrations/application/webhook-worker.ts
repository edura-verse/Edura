import { request } from 'node:https';
import type { LookupFunction } from 'node:net';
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
import { originOf, secretAad } from './webhooks.js';

/** Wait before attempts 2..6; the sixth failure marks the delivery failed. */
export const RETRY_DELAYS_S = [60, 300, 1800, 7200, 43200];
/** This many failures in a row pauses the endpoint and tells the person who added it. */
export const PAUSE_AFTER = 20;
const BATCH = 20;
/** One deadline per delivery: DNS check, connect, TLS and the response status together. */
const TIMEOUT_MS = 5000;
/**
 * A claimed delivery is hidden this long; if the process dies mid-send it is retried after it.
 * Longer than a whole batch of sends, and the batch stops early if it ever runs short.
 */
const LEASE_MS = BATCH * TIMEOUT_MS + 60_000;

type Due = {
  id: string;
  endpoint_id: string;
  event: string;
  payload: unknown;
  attempts: number;
  url: string;
  secret_sealed: string;
};

/** One signed POST to an address the SSRF guard just checked. Resolves to the HTTP status. */
export interface WebhookRequest {
  url: string;
  /** The first checked address; `addresses` holds every one the sender may try. */
  address: string;
  family: 4 | 6;
  addresses: { address: string; family: 4 | 6 }[];
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}
export type WebhookSender = (r: WebhookRequest) => Promise<number>;

/** A DNS lookup that can only answer with addresses already checked (no second resolution). */
export const pinnedLookup =
  (addrs: { address: string; family: 4 | 6 }[]): LookupFunction =>
  (_host, opts, cb) => {
    const first = addrs[0] as (typeof addrs)[number];
    return (opts as { all?: boolean }).all
      ? (cb as (e: null, a: { address: string; family: number }[]) => void)(null, addrs)
      : cb(null, first.address, first.family);
  };

/**
 * node:https with the checked address pinned: SNI and the Host header keep the name, redirects are
 * never followed (http.request does not follow them), no pooled socket is reused, the body is dropped.
 */
export const httpsSend: WebhookSender = (r) =>
  new Promise((resolve, reject) => {
    const req = request(
      r.url,
      {
        method: 'POST',
        headers: { ...r.headers, 'content-length': String(Buffer.byteLength(r.body)) },
        lookup: pinnedLookup(r.addresses),
        agent: false,
        signal: r.signal,
      },
      (res) => {
        resolve(res.statusCode ?? 0);
        res.destroy();
      },
    );
    req.on('error', reject);
    req.end(r.body);
  });

/** Rejects when the signal fires: bounds the DNS check by the same deadline as the send. */
const deadline = (signal: AbortSignal) => {
  const p = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timed out')), { once: true });
  });
  p.catch(() => undefined); // it fires after the race is over too; that is not an error
  return p;
};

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
  async runOnce(sendImpl: WebhookSender = httpsSend): Promise<number> {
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
        n += await this.forTenant(inst, actor, sendImpl);
      return n;
    } finally {
      this.running = false;
    }
  }

  private async forTenant(inst: string, actor: string, sendImpl: WebhookSender) {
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
          update webhook_deliveries d set next_attempt_at = now() + make_interval(secs => ${LEASE_MS / 1000})
          from webhook_endpoints e
          where e.id = d.endpoint_id and d.id in (
            select d2.id from webhook_deliveries d2 join webhook_endpoints e2 on e2.id = d2.endpoint_id
            where d2.status = 'pending' and d2.next_attempt_at <= now() and e2.active
            order by d2.next_attempt_at limit ${BATCH} for update of d2 skip locked)
          returning d.id, d.endpoint_id, d.event, d.payload, d.attempts, e.url, e.secret_sealed`)
      ).rows;
    });
    const claimed = Date.now();
    let n = 0;
    for (const d of batch) {
      // The rest of a batch that ran long goes back to the queue when its lease ends.
      if (Date.now() - claimed > LEASE_MS - 2 * TIMEOUT_MS) break;
      await this.send(ctx, d, sendImpl);
      n++;
    }
    return n;
  }

  private async send(ctx: Parameters<Db['withTenant']>[0], d: Due, sendImpl: WebhookSender) {
    const body = JSON.stringify(d.payload);
    let code: number | null = null;
    let error: string | null = null;
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      // Refused at send time too: the name is resolved and checked now, and the connection goes to
      // one of exactly those addresses (pinnedLookup), so a DNS answer that changes in between is never used.
      const to = await Promise.race([assertPublicUrl(d.url), deadline(signal)]);
      const secret = this.box.decrypt(d.secret_sealed, secretAad(ctx.tenantId)).toString();
      code = await sendImpl({
        url: d.url,
        address: to.address,
        family: to.family,
        addresses: to.addresses,
        signal,
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Edura-Webhooks/1',
          'edura-signature': sign(secret, body, Math.floor(Date.now() / 1000)),
          'edura-event': d.event,
          'edura-delivery': d.id,
        },
        body,
      });
      if (code < 200 || code >= 300) error = `HTTP ${code}`;
    } catch (e) {
      error = signal.aborted
        ? 'No answer within 5 seconds'
        : (e as { code?: string }).code === 'WEBHOOK_URL_NOT_ALLOWED'
          ? 'The webhook address is not allowed'
          : (e instanceof Error ? e.message : String(e)).slice(0, 300) || 'request failed';
    }
    // Written only if nobody recorded this attempt first (a worker whose lease ran out): never
    // rewinds attempts or turns a sent delivery into a failed one.
    const current = sql`status = 'pending' and attempts = ${d.attempts}`;
    await this.db.withTenant(ctx, async (tx) => {
      if (!error) {
        const r = await tx.execute(sql`
          update webhook_deliveries set status = 'sent', attempts = attempts + 1, last_status_code = ${code}, last_error = null
          where id = ${d.id} and ${current}`);
        if (r.rowCount)
          await tx.execute(
            sql`update webhook_endpoints set failures_in_row = 0 where id = ${d.endpoint_id}`,
          );
        return;
      }
      const attempts = d.attempts + 1;
      const delay = RETRY_DELAYS_S[attempts - 1];
      const r = await tx.execute(sql`
        update webhook_deliveries set attempts = ${attempts}, last_status_code = ${code}, last_error = ${error},
          ${delay === undefined ? sql`status = 'failed'` : sql`next_attempt_at = now() + make_interval(secs => ${delay})`}
        where id = ${d.id} and ${current}`);
      if (!r.rowCount) return;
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
          body: `Edura paused the webhook to ${originOf(e.url)} after ${PAUSE_AFTER} failed deliveries in a row. Fix the receiver, then resume it in Integrations.`,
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
