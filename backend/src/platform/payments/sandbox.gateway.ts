import { createHmac } from 'node:crypto';
import { AppError } from '../errors/app-error.js';
import { assertFresh, assertSignature, hmacSign } from '../webhooks/verify.js';
import type { GatewayEvent, PaymentGateway, RawWebhook } from './payment-gateway.port.js';

/**
 * The test provider: no outside call, no money. It exists so the whole flow (intent, checkout page,
 * signed notification, receipt) can be run end to end. It is not registered when NODE_ENV=production
 * and every screen that uses it says SANDBOX.
 */
export class SandboxGateway implements PaymentGateway {
  readonly key = 'sandbox';
  readonly label = 'Sandbox (testing only, no real money)';
  readonly sandbox = true;
  readonly credentialKeys = [] as const;
  private readonly secret: Buffer;

  constructor(
    appKey: string,
    private readonly webOrigin: string,
  ) {
    // Derived from the app key: nothing new to configure, and never a production secret.
    this.secret = createHmac('sha256', appKey).update('edura-sandbox-payments-v1').digest();
  }

  async createCheckout(req: { intentId: string }) {
    return {
      providerRef: `sbx_${req.intentId}`,
      checkoutUrl: `${this.webOrigin}/fees/pay/${req.intentId}`,
    };
  }

  /** What the provider would send: the signature header value for a raw body. */
  sign(body: Buffer): string {
    return hmacSign(this.secret, body, { prefix: 'sha256=' });
  }

  readWebhook(raw: RawWebhook): GatewayEvent {
    const header = raw.headers['x-sandbox-signature'];
    // Signature first, before the body is parsed or believed.
    assertSignature(this.secret, raw.body, typeof header === 'string' ? header : undefined, {
      prefix: 'sha256=',
    });
    let e: {
      id?: unknown;
      type?: unknown;
      providerRef?: unknown;
      amountMinor?: unknown;
      createdAt?: unknown;
      reason?: unknown;
    };
    try {
      e = JSON.parse(raw.body.toString('utf8'));
    } catch {
      throw new AppError('PAYMENT_WEBHOOK_REJECTED');
    }
    assertFresh(Number(e.createdAt));
    if (
      typeof e.id !== 'string' ||
      typeof e.providerRef !== 'string' ||
      !Number.isSafeInteger(e.amountMinor) ||
      (e.type !== 'payment.succeeded' && e.type !== 'payment.failed')
    )
      throw new AppError('PAYMENT_WEBHOOK_REJECTED');
    return {
      eventId: e.id,
      providerRef: e.providerRef,
      type: e.type,
      amountMinor: e.amountMinor as number,
      reason: typeof e.reason === 'string' ? e.reason : undefined,
    };
  }
}
