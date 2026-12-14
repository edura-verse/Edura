import { z } from 'zod';
import { ProviderError, retryableStatus } from '../../domain/delivery.js';
import { safeJson } from './resend.js';
import type { ChannelAdapter, FetchLike, OutgoingMessage, SendResult } from './types.js';

/**
 * WhatsApp through the Meta Cloud API (https://developers.facebook.com/docs/whatsapp/cloud-api).
 * Only approved TEMPLATE messages are sent: free text works only inside a 24-hour customer window
 * and a school writing first is always outside it.
 */
export const whatsappConfig = z.object({
  /** The sending number's id in WhatsApp Manager (not the phone number itself). */
  phoneNumberId: z.string().regex(/^\d{5,25}$/),
  apiVersion: z
    .string()
    .regex(/^v\d{2}\.\d$/)
    .default('v21.0'),
  ratePerSecond: z.number().min(1).max(80).default(20),
});

/**
 * Meta error codes worth another try (rate limits, temporary service trouble). Every other
 * 4xx answer (bad number, template problem, expired token, recipient blocked) is permanent.
 */
const RETRYABLE_CODES = new Set([
  1, 2, 4, 17, 32, 613, 80007, 130429, 131000, 131016, 133004, 133016,
]);

export function whatsappAdapter(
  accessToken: string,
  raw: unknown,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): ChannelAdapter {
  const cfg = whatsappConfig.parse(raw);
  return {
    channel: 'whatsapp',
    provider: 'meta',
    // Meta takes no idempotency key: after a crash we cannot safely send again.
    idempotent: false,
    ratePerSecond: cfg.ratePerSecond,
    sandbox: false,
    async send(m: OutgoingMessage): Promise<SendResult> {
      if (!m.template)
        throw new ProviderError('WhatsApp needs an approved template', false, 'no_template');
      const body = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: m.to,
        type: 'template',
        template: {
          name: m.template.name,
          language: { code: m.template.language },
          ...(m.template.params.length && {
            components: [
              {
                type: 'body',
                parameters: m.template.params.map((text) => ({ type: 'text', text })),
              },
            ],
          }),
        },
      };
      let res: Awaited<ReturnType<FetchLike>>;
      try {
        res = await fetchImpl(
          `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`,
          {
            method: 'POST',
            headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(10_000),
          },
        );
      } catch (e) {
        throw new ProviderError(`WhatsApp unreachable: ${(e as Error).message}`, true, 'network');
      }
      const text = await res.text();
      const json = safeJson(text) as
        | { messages?: { id?: string }[]; error?: { code?: number; message?: string } }
        | undefined;
      if (res.ok) {
        const id = json?.messages?.[0]?.id;
        if (!id)
          throw new ProviderError('Meta accepted the message but returned no id', true, 'no_id');
        return { providerRef: id };
      }
      const code = json?.error?.code;
      throw new ProviderError(
        `Meta answered ${res.status}${code ? ` (code ${code})` : ''}${json?.error?.message ? `: ${json.error.message}` : ''}`,
        retryableStatus(res.status) || (code !== undefined && RETRYABLE_CODES.has(code)),
        code ? `meta_${code}` : `http_${res.status}`,
      );
    },
  };
}
