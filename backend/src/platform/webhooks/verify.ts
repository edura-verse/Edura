import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/db.js';
import { AppError } from '../errors/app-error.js';

/** Constant-time string compare (the lengths may differ: both sides are hashed first). */
export function constantTimeEqual(a: string | Buffer, b: string | Buffer): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export interface HmacOptions {
  /** Default sha256. */
  algorithm?: 'sha1' | 'sha256' | 'sha512';
  /** How the provider writes the signature. Default hex. */
  encoding?: 'hex' | 'base64';
  /** A fixed prefix the provider puts before the value ("sha256=", "v1="). */
  prefix?: string;
}

/** The signature a provider would send for `payload` (the RAW request body, exactly as received). */
export function hmacSign(
  secret: string | Buffer,
  payload: string | Buffer,
  o: HmacOptions = {},
): string {
  return `${o.prefix ?? ''}${createHmac(o.algorithm ?? 'sha256', secret)
    .update(payload)
    .digest(o.encoding ?? 'hex')}`;
}

/** True when `signature` matches. Compared in constant time. Verify BEFORE parsing or trusting the body. */
export function verifyHmac(
  secret: string | Buffer,
  payload: string | Buffer,
  signature: string | undefined | null,
  o: HmacOptions = {},
): boolean {
  // A header sent twice arrives as an array: that is never a valid signature, and must not throw.
  if (typeof signature !== 'string' || !signature) return false;
  return constantTimeEqual(hmacSign(secret, payload, o), signature);
}

/** Throws WEBHOOK_SIGNATURE_INVALID unless the signature matches. */
export function assertSignature(
  secret: string | Buffer,
  payload: string | Buffer,
  signature: string | undefined | null,
  o: HmacOptions = {},
): void {
  if (!verifyHmac(secret, payload, signature, o)) throw new AppError('WEBHOOK_SIGNATURE_INVALID');
}

/**
 * Throws WEBHOOK_TOO_OLD when the event's timestamp (unix SECONDS) is further from now than the
 * provider's replay window (default 5 minutes, either direction).
 */
export function assertFresh(
  timestampSeconds: number,
  o: { toleranceS?: number; now?: Date } = {},
): void {
  const now = Math.floor((o.now ?? new Date()).getTime() / 1000);
  if (
    !Number.isFinite(timestampSeconds) ||
    Math.abs(now - timestampSeconds) > (o.toleranceS ?? 300)
  )
    throw new AppError('WEBHOOK_TOO_OLD');
}

/**
 * Records an inbound provider event once. `first` is false for a replay or a duplicate delivery
 * (same provider and event id): answer 200 and do nothing more. Call inside the tenant transaction
 * that also applies the event, so "recorded" and "applied" commit together.
 */
export async function recordWebhookEvent(
  tx: Tx,
  e: {
    institutionId: string;
    provider: string;
    eventId: string;
    eventType?: string;
    payload?: unknown;
  },
): Promise<{ first: boolean; id: string | null }> {
  const r = await tx.execute<{ id: string }>(sql`
    insert into provider_webhook_events (institution_id, provider, event_id, event_type, payload)
    values (${e.institutionId}, ${e.provider}, ${e.eventId}, ${e.eventType ?? null}, ${e.payload === undefined ? null : JSON.stringify(e.payload)}::jsonb)
    on conflict (provider, event_id) do nothing returning id`);
  const row = r.rows[0];
  return { first: Boolean(row), id: row?.id ?? null };
}

export async function markWebhookProcessed(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`update provider_webhook_events set processed_at = now() where id = ${id}`);
}
