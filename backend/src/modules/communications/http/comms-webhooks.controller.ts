import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Public } from '../../../platform/authz/access.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  constantTimeEqual,
  markWebhookProcessed,
  recordWebhookEvent,
} from '../../../platform/webhooks/verify.js';
import { applyReceipt } from '../application/dispatcher.js';
import {
  parseMeta,
  parseResend,
  type Receipt,
  verifyMeta,
  verifySvix,
} from '../application/receipts.js';
import { COMMS_SECRETS, type CommsSecrets } from '../application/tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The channel in the address, the provider that carries it, and the credential that signs its callbacks. */
const BY_CHANNEL = {
  whatsapp: { provider: 'meta', signing: 'app_secret' },
  email: { provider: 'resend', signing: 'webhook_secret' },
} as const;
type Channel = keyof typeof BY_CHANNEL;

const header = (req: FastifyRequest, name: string) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * Delivery receipts from the providers. Public (no session): trust comes from the provider's signature
 * over the RAW body, checked in constant time before anything is read from it. A wrong signature, an
 * unknown institute and a channel with no secret all answer the same 401, so the address leaks nothing.
 */
@Controller('webhooks/comms')
export class CommsWebhooksController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(COMMS_SECRETS) private readonly secrets: CommsSecrets,
  ) {}

  private target(channel: string, institutionId: string) {
    if (!(channel in BY_CHANNEL) || !UUID.test(institutionId))
      throw new AppError('RESOURCE_NOT_FOUND');
    return BY_CHANNEL[channel as Channel];
  }

  private secret(institutionId: string, provider: string, key: string) {
    return this.db.withTenant({ tenantId: institutionId, campus: ALL_CAMPUSES }, (tx) =>
      this.secrets.get(tx, institutionId, provider, key),
    );
  }

  /** Meta's one-time handshake when the webhook is saved: echo the challenge if the verify token matches. */
  @Public()
  @Get(':channel/:institutionId')
  async handshake(
    @Param('channel') channel: string,
    @Param('institutionId') institutionId: string,
    @Query() q: Record<string, string | undefined>,
  ) {
    const t = this.target(channel, institutionId);
    if (t.provider !== 'meta') throw new AppError('RESOURCE_NOT_FOUND');
    const want = await this.secret(institutionId, t.provider, 'verify_token');
    const got = q['hub.verify_token'];
    if (!want || !got || q['hub.mode'] !== 'subscribe' || !constantTimeEqual(want, got))
      throw new AppError('WEBHOOK_SIGNATURE_INVALID');
    return q['hub.challenge'] ?? '';
  }

  @Public()
  @Post(':channel/:institutionId')
  @HttpCode(200)
  async receive(
    @Param('channel') channel: string,
    @Param('institutionId') institutionId: string,
    @Req() req: FastifyRequest & { rawBody?: Buffer },
  ) {
    const t = this.target(channel, institutionId);
    const raw = req.rawBody;
    const secret = await this.secret(institutionId, t.provider, t.signing);
    if (!raw || !secret) throw new AppError('WEBHOOK_SIGNATURE_INVALID');
    let receipts: Receipt[];
    if (t.provider === 'meta') {
      if (!verifyMeta(raw, header(req, 'x-hub-signature-256'), secret))
        throw new AppError('WEBHOOK_SIGNATURE_INVALID');
      receipts = parseMeta(req.body);
    } else {
      const id = header(req, 'svix-id');
      const ok = verifySvix(
        raw,
        { id, timestamp: header(req, 'svix-timestamp'), signature: header(req, 'svix-signature') },
        secret,
      );
      if (!ok || !id) throw new AppError('WEBHOOK_SIGNATURE_INVALID');
      receipts = parseResend(req.body, id);
    }
    let applied = 0;
    let waiting = 0;
    for (const r of receipts) {
      const done = await this.db
        .withTenant({ tenantId: institutionId, campus: ALL_CAMPUSES }, async (tx) => {
          // The event id carries the institute, so one institute can never use up another's event.
          const ev = await recordWebhookEvent(tx, {
            institutionId,
            provider: t.provider,
            eventId: `${institutionId}:${r.eventId}`,
            eventType: r.status,
          });
          if (!ev.first) return 'duplicate' as const;
          const known = await applyReceipt(tx, { provider: t.provider, ...r });
          if (!known) {
            // The provider can answer before we have saved its message id: do not remember the event,
            // so its retry is applied once the id is there.
            throw new AppError('RESOURCE_NOT_FOUND');
          }
          if (ev.id) await markWebhookProcessed(tx, ev.id);
          return 'applied' as const;
        })
        .catch((e: unknown) => {
          if (e instanceof AppError && e.code === 'RESOURCE_NOT_FOUND') return 'waiting' as const;
          throw e;
        });
      if (done === 'applied') applied++;
      if (done === 'waiting') waiting++;
    }
    // 404 makes the provider send the whole callback again later; events already applied are skipped by the dedupe table.
    if (waiting) throw new AppError('RESOURCE_NOT_FOUND');
    return { received: receipts.length, applied };
  }
}
