import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type ExternalChannel, ProviderError } from '../../domain/delivery.js';
import type { ChannelAdapter, OutgoingMessage, SendResult } from './types.js';

/**
 * The SANDBOX provider: lets every flow be tried end to end without an outside account. It sends
 * nothing anywhere. Refused when NODE_ENV=production; every screen that uses it shows a SANDBOX banner.
 */
export const sandboxConfig = z.object({
  /** Addresses or numbers this sandbox always fails for (to try retries and the failed state). */
  failTo: z.array(z.string().max(200)).max(200).default([]),
  /** retryable: a temporary error, retried with backoff. permanent: refused for good. */
  failMode: z.enum(['retryable', 'permanent']).default('retryable'),
  /** auto: a "delivered" receipt straight away. none: stays "sent" (then "unknown"). */
  receipts: z.enum(['auto', 'none']).default('auto'),
  ratePerSecond: z.number().min(1).max(1000).default(1000),
});
export type SandboxConfig = z.infer<typeof sandboxConfig>;

/** What the sandbox "sent", newest last. Tests read it; it is capped so it never grows unbounded. */
export const sandboxOutbox: (OutgoingMessage & { ref: string; channel: ExternalChannel })[] = [];
const OUTBOX_MAX = 2000;

export function sandboxAdapter(channel: ExternalChannel, raw: unknown): ChannelAdapter {
  const cfg = sandboxConfig.parse(raw ?? {});
  return {
    channel,
    provider: 'sandbox',
    // Like the real providers: email's honours an idempotency key, SMS and WhatsApp's do not.
    idempotent: channel === 'email',
    ratePerSecond: cfg.ratePerSecond,
    sandbox: true,
    async send(m: OutgoingMessage): Promise<SendResult> {
      if (cfg.failTo.includes(m.to))
        throw new ProviderError(
          `sandbox: forced ${cfg.failMode} failure`,
          cfg.failMode === 'retryable',
          'sandbox_forced',
        );
      const ref = `sbx_${randomUUID()}`;
      sandboxOutbox.push({ ...m, ref, channel });
      if (sandboxOutbox.length > OUTBOX_MAX)
        sandboxOutbox.splice(0, sandboxOutbox.length - OUTBOX_MAX);
      return { providerRef: ref, receipt: cfg.receipts === 'auto' ? 'delivered' : undefined };
    },
  };
}
