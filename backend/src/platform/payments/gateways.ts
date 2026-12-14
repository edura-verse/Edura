import type { Env } from '../config/env.js';
import type { PaymentGateway, ProviderInfo } from './payment-gateway.port.js';
import { SandboxGateway } from './sandbox.gateway.js';

export const GATEWAYS = Symbol('PAYMENT_GATEWAYS');

/** Providers Edura plans to connect. None is built yet: each needs a merchant account (docs/integrations/payments.md). */
const PLANNED: ProviderInfo[] = [
  { key: 'jazzcash', label: 'JazzCash', sandbox: false, built: false },
  { key: 'easypaisa', label: 'Easypaisa', sandbox: false, built: false },
  { key: 'safepay', label: 'Safepay', sandbox: false, built: false },
  { key: 'payfast', label: 'PayFast', sandbox: false, built: false },
  { key: 'raast', label: '1Link / Raast', sandbox: false, built: false },
];

export class GatewayRegistry {
  private readonly built = new Map<string, PaymentGateway>();
  /** The sandbox adapter, when this environment may run it. */
  readonly sandbox: SandboxGateway | null;

  constructor(env: Pick<Env, 'NODE_ENV' | 'APP_ENCRYPTION_KEY' | 'WEB_ORIGINS'>) {
    // Never in production: not registered, so it cannot be chosen, started or answered to.
    this.sandbox =
      env.NODE_ENV === 'production'
        ? null
        : new SandboxGateway(env.APP_ENCRYPTION_KEY, env.WEB_ORIGINS[0] ?? 'http://localhost:3000');
    if (this.sandbox) this.built.set(this.sandbox.key, this.sandbox);
  }

  get(key: string | null | undefined): PaymentGateway | undefined {
    return key ? this.built.get(key) : undefined;
  }

  providers(): ProviderInfo[] {
    return [
      ...[...this.built.values()].map((g) => ({
        key: g.key,
        label: g.label,
        sandbox: g.sandbox,
        built: true,
      })),
      ...PLANNED,
    ];
  }
}
