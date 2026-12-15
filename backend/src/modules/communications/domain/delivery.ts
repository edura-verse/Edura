// The delivery state machine (spec 4.6): queued -> sent -> delivered | failed | unknown.
//   queued     waiting for the dispatcher (or for the next retry)
//   sent       the provider accepted it. NOT proof it arrived.
//   delivered  a delivery receipt from the provider arrived. The only way to be "delivered".
//   failed     the provider refused it for good, or every retry failed
//   unknown    accepted, but no receipt ever came (or the worker died mid-send for a provider that
//              cannot be asked "did you get this?"): nobody can say whether it arrived
// Besides these: skipped (we chose not to send: opted out, no contact) and not_configured.

export const DELIVERY_STATUSES = [
  'queued',
  'sent',
  'delivered',
  'failed',
  'unknown',
  'skipped',
  'not_configured',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const CHANNELS = ['in_app', 'email', 'sms', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];
/** Channels that leave the app. */
export const EXTERNAL_CHANNELS = ['email', 'sms', 'whatsapp'] as const;
export type ExternalChannel = (typeof EXTERNAL_CHANNELS)[number];
export const isExternal = (c: string): c is ExternalChannel =>
  (EXTERNAL_CHANNELS as readonly string[]).includes(c);

const NEXT: Record<DeliveryStatus, DeliveryStatus[]> = {
  queued: ['sent', 'failed', 'unknown', 'skipped', 'not_configured', 'queued'],
  // A late receipt may still settle an unknown one.
  sent: ['delivered', 'failed', 'unknown'],
  unknown: ['delivered', 'failed'],
  delivered: [],
  failed: ['queued'], // only by a person pressing "Retry failed"
  skipped: [],
  not_configured: [],
};
export const canMove = (from: DeliveryStatus, to: DeliveryStatus): boolean =>
  NEXT[from].includes(to);

/** Waits before retry 1, 2, 3 ... (milliseconds): 30 s, 2 min, 10 min, 1 h, 6 h. */
export const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000, 21_600_000];
export const MAX_ATTEMPTS = 5;
export const backoffMs = (attemptsMade: number): number =>
  BACKOFF_MS[Math.min(Math.max(attemptsMade, 1), BACKOFF_MS.length) - 1] as number;

/** How long a "sent" delivery waits for a receipt before it becomes "unknown". */
export const UNKNOWN_AFTER_MS: Record<ExternalChannel, number> = {
  email: 24 * 3_600_000,
  sms: 6 * 3_600_000,
  whatsapp: 24 * 3_600_000,
};

/** What an adapter throws. `retryable` decides between waiting and giving up. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly code = 'provider_error',
  ) {
    super(message);
  }
}

/** HTTP status of a provider answer -> retry or not. 408/425/429 and 5xx are worth another try. */
export const retryableStatus = (s: number): boolean =>
  s === 408 || s === 425 || s === 429 || s >= 500;
