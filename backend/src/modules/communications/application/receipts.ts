import { createHmac, timingSafeEqual } from 'node:crypto';

// Provider delivery receipts: how a message becomes "delivered" (or "failed" after it was accepted).
// Verification follows each provider's documented scheme; comparison is constant-time.

export interface Receipt {
  /** The provider's id for the message (matches notification_deliveries.provider_ref). */
  ref: string;
  status: 'delivered' | 'failed';
  at: Date;
  error?: string;
  /** Unique per event: the same event delivered twice is handled once. */
  eventId: string;
}

const safeEqual = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** Meta: `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body keyed with the app secret>`. */
export function verifyMeta(
  rawBody: Buffer | string,
  header: string | undefined,
  appSecret: string,
): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const want = createHmac('sha256', appSecret).update(rawBody).digest();
  const got = Buffer.from(header.slice(7), 'hex');
  return safeEqual(want, got);
}

/** Meta statuses older than this are refused (Meta retries a webhook for up to 7 days). */
export const META_REPLAY_MS = 7 * 24 * 3_600_000;

interface MetaBody {
  entry?: {
    changes?: {
      value?: {
        statuses?: {
          id?: string;
          status?: string;
          timestamp?: string;
          errors?: { code?: number; title?: string; message?: string }[];
        }[];
      };
    }[];
  }[];
}

export function parseMeta(body: unknown, now = new Date()): Receipt[] {
  const out: Receipt[] = [];
  for (const e of (body as MetaBody)?.entry ?? [])
    for (const ch of e.changes ?? [])
      for (const s of ch.value?.statuses ?? []) {
        if (!s.id || !s.status) continue;
        const at = new Date(Number(s.timestamp) * 1000);
        if (Number.isNaN(at.getTime()) || now.getTime() - at.getTime() > META_REPLAY_MS) continue;
        // "sent" is our own state, set when Meta accepted it; "read" proves it was delivered.
        if (s.status === 'delivered' || s.status === 'read')
          out.push({ ref: s.id, status: 'delivered', at, eventId: `${s.id}:${s.status}` });
        else if (s.status === 'failed') {
          const err = s.errors?.[0];
          out.push({
            ref: s.id,
            status: 'failed',
            at,
            eventId: `${s.id}:failed`,
            error: `WhatsApp: ${err?.title ?? err?.message ?? 'failed'}${err?.code ? ` (code ${err.code})` : ''}`,
          });
        }
      }
  return out;
}

/** Resend webhooks are signed with Svix: `v1,<base64 HMAC-SHA256 of "id.timestamp.body">`, key = base64 after "whsec_". */
export const SVIX_TOLERANCE_S = 300;
export function verifySvix(
  rawBody: Buffer | string,
  h: { id?: string; timestamp?: string; signature?: string },
  secret: string,
  now = new Date(),
): boolean {
  if (!h.id || !h.timestamp || !h.signature) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now.getTime() / 1000 - ts) > SVIX_TOLERANCE_S) return false;
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const want = createHmac('sha256', key).update(`${h.id}.${h.timestamp}.`).update(rawBody).digest();
  return h.signature
    .split(' ')
    .some((p) => p.startsWith('v1,') && safeEqual(want, Buffer.from(p.slice(3), 'base64')));
}

export function parseResend(body: unknown, eventId: string, now = new Date()): Receipt[] {
  const b = body as {
    type?: string;
    created_at?: string;
    data?: { email_id?: string; bounce?: { message?: string } };
  };
  const ref = b?.data?.email_id;
  if (!ref || !b.type) return [];
  const at = b.created_at ? new Date(b.created_at) : now;
  if (b.type === 'email.delivered') return [{ ref, status: 'delivered', at, eventId }];
  if (b.type === 'email.bounced' || b.type === 'email.failed')
    return [
      {
        ref,
        status: 'failed',
        at,
        eventId,
        error: `Email: ${b.data?.bounce?.message ?? b.type.slice(6)}`,
      },
    ];
  return [];
}
