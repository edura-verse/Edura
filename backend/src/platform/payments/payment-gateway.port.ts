/**
 * One online payment provider (JazzCash, Easypaisa, Safepay, PayFast, 1Link/Raast...). The adapter
 * makes the real HTTP calls and checks the provider's own signature scheme; Edura never moves money.
 * It sits behind PaymentCollectionPort (ADR-0005): the records it feeds are the same append-only
 * fee_payments rows a person at the counter creates.
 */
export type GatewayEventType = 'payment.succeeded' | 'payment.failed';

export interface GatewayEvent {
  /** Unique per provider: the same id arriving twice is processed once. */
  eventId: string;
  /** The provider's reference for the checkout we created (payment_intents.provider_ref). */
  providerRef: string;
  type: GatewayEventType;
  amountMinor: number;
  reason?: string;
}

export interface CheckoutRequest {
  intentId: string;
  amountMinor: number;
  description: string;
  payerName: string;
  /** Where the provider sends the payer back to. */
  returnUrl: string;
  credentials: Record<string, string>;
}

export interface RawWebhook {
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export interface PaymentGateway {
  readonly key: string;
  readonly label: string;
  /** Test-only provider: refused when NODE_ENV=production, SANDBOX banner on every screen that uses it. */
  readonly sandbox: boolean;
  /** The credentials an institute must store (platform/secrets) before this provider can be switched on. Sandbox: none. */
  readonly credentialKeys: readonly string[];
  createCheckout(req: CheckoutRequest): Promise<{ providerRef: string; checkoutUrl: string }>;
  /** Verifies the signature (constant time) and freshness, then reads the event. Throws PAYMENT_WEBHOOK_REJECTED.
   *  The institute is known from the callback URL (payments/webhooks/:provider/:institutionId), so its own credentials are passed in. */
  readWebhook(raw: RawWebhook, credentials: Record<string, string>): GatewayEvent;
}

/** What the Payment Gateway settings page lists, built or not. */
export interface ProviderInfo {
  key: string;
  label: string;
  sandbox: boolean;
  /** false: no adapter yet (needs a merchant account); see docs/integrations/payments.md. */
  built: boolean;
}
