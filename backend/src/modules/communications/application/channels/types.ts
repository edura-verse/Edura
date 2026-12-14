import type { ExternalChannel } from '../../domain/delivery.js';

export interface OutgoingMessage {
  /** An email address, or a phone number as digits with the country code (no +). */
  to: string;
  subject?: string;
  text: string;
  /** Stable per delivery: a retry sends the same key. */
  idempotencyKey: string;
  /** WhatsApp: only a template Meta approved may be sent. Variable i of the text is params[i-1]. */
  template?: { name: string; language: string; params: string[] };
}

export interface SendResult {
  /** The provider's id for the message: how its delivery receipt is matched back. */
  providerRef: string;
  /** Only the sandbox: the receipt it simulates straight away. A real provider's arrives by webhook. */
  receipt?: 'delivered' | 'failed';
}

export interface ChannelAdapter {
  readonly channel: ExternalChannel;
  readonly provider: string;
  /** The provider honours our idempotency key, so sending again after a crash cannot duplicate. */
  readonly idempotent: boolean;
  /** Messages per second this institute's account may send. */
  readonly ratePerSecond: number;
  /** Shown as a SANDBOX banner everywhere it is used. */
  readonly sandbox: boolean;
  /** Throws ProviderError (retryable or not) when the provider refuses or cannot be reached. */
  send(m: OutgoingMessage): Promise<SendResult>;
}

export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
