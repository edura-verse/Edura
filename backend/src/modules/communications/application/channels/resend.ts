import { z } from 'zod';
import { ProviderError, retryableStatus } from '../../domain/delivery.js';
import type { ChannelAdapter, FetchLike, OutgoingMessage, SendResult } from './types.js';

/** Email through Resend (https://resend.com/docs/api-reference/emails/send-email). */
export const resendConfig = z.object({
  /** Must be on a domain verified in Resend, e.g. "Hope Academy <noreply@hopeacademy.example>". */
  from: z.string().trim().min(5).max(200),
  ratePerSecond: z.number().min(1).max(10).default(2),
});

export function resendAdapter(
  apiKey: string,
  raw: unknown,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): ChannelAdapter {
  const cfg = resendConfig.parse(raw);
  return {
    channel: 'email',
    provider: 'resend',
    idempotent: true,
    ratePerSecond: cfg.ratePerSecond,
    sandbox: false,
    async send(m: OutgoingMessage): Promise<SendResult> {
      let res: Awaited<ReturnType<FetchLike>>;
      try {
        res = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
            // Resend returns the first answer again for a repeated key, so a retry cannot send twice.
            'idempotency-key': m.idempotencyKey,
          },
          body: JSON.stringify({
            from: cfg.from,
            to: [m.to],
            subject: m.subject ?? '',
            text: m.text,
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (e) {
        throw new ProviderError(
          `email provider unreachable: ${(e as Error).message}`,
          true,
          'network',
        );
      }
      const body = await res.text();
      if (res.ok) {
        const id = (safeJson(body) as { id?: string } | undefined)?.id;
        if (!id)
          throw new ProviderError('Resend accepted the email but returned no id', true, 'no_id');
        return { providerRef: id };
      }
      const err = safeJson(body) as { name?: string; message?: string } | undefined;
      // 409 concurrent_idempotent_requests: the first try is still running; wait and ask again.
      const retry = retryableStatus(res.status) || err?.name === 'concurrent_idempotent_requests';
      throw new ProviderError(
        `Resend answered ${res.status}${err?.message ? `: ${err.message}` : ''}`,
        retry,
        err?.name ?? `http_${res.status}`,
      );
    },
  };
}

export function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
