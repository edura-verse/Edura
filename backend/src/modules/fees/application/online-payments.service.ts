import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import type { Tx } from '../../../platform/db/db.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { GATEWAYS, type GatewayRegistry } from '../../../platform/payments/gateways.js';
import type {
  GatewayEvent,
  PaymentGateway,
  RawWebhook,
} from '../../../platform/payments/payment-gateway.port.js';
import { ProviderSecrets } from '../../../platform/secrets/provider-secrets.js';
import { markWebhookProcessed, recordWebhookEvent } from '../../../platform/webhooks/verify.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { inList, recordPayments } from './payments.js';

const INTENT_MINUTES = 30;

type IntentRow = {
  id: string;
  status: string;
  voucher_id: string;
  student_user_id: string;
  payer_user_id: string;
  amount_minor: number;
  provider: string;
  provider_ref: string | null;
  checkout_url: string | null;
  receipt_id: string | null;
  failure_reason: string | null;
  expires_at: string;
  institution_id: string;
};
const INTENT = sql`i.id, i.status, i.voucher_id, i.student_user_id, i.payer_user_id, i.amount_minor, i.provider, i.provider_ref,
  i.checkout_url, i.receipt_id, i.failure_reason, i.expires_at::text as expires_at, i.institution_id`;

@Injectable()
export class OnlinePaymentsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(GATEWAYS) private readonly gateways: GatewayRegistry,
    @Inject(ProviderSecrets) private readonly secrets: ProviderSecrets,
  ) {
    super(db);
  }

  /** The institute's stored credentials for a provider; null when any the adapter needs is missing. */
  private async credentials(
    tx: Tx,
    institutionId: string,
    gw: PaymentGateway,
  ): Promise<Record<string, string> | null> {
    const out: Record<string, string> = {};
    for (const k of gw.credentialKeys) {
      const v = await this.secrets.reveal(tx, institutionId, gw.key, k);
      if (!v) return null;
      out[k] = v;
    }
    return out;
  }

  /** A provider is usable only when it is built here, switched on, and every credential it needs is stored. */
  private async usable(tx: Tx, institutionId: string) {
    const [s] = (
      await tx.execute<{ p: string | null; e: boolean }>(
        sql`select gateway_provider as p, gateway_enabled as e from fee_settings`,
      )
    ).rows;
    const gw = s?.e ? this.gateways.get(s.p) : undefined;
    const credentials = gw ? await this.credentials(tx, institutionId, gw) : null;
    return { gw: gw && credentials ? gw : undefined, credentials: credentials ?? {} };
  }

  private shape(i: IntentRow & { receipt_no?: number | null; voucher_no?: number }) {
    const gw = this.gateways.get(i.provider);
    return {
      id: i.id,
      status: i.status,
      voucherId: i.voucher_id,
      voucherNo: i.voucher_no,
      amountMinor: i.amount_minor,
      provider: i.provider,
      sandbox: gw?.sandbox ?? i.provider === 'sandbox',
      checkoutUrl: i.status === 'pending' ? i.checkout_url : null,
      receiptId: i.receipt_id,
      receiptNo: i.receipt_no ?? null,
      failureReason: i.failure_reason,
      expiresAt: i.expires_at,
    };
  }

  // ── Settings (staff) ───────────────────────────────────────────────────
  settings(a: Actor) {
    return this.tenant(a, async (tx) => {
      const [s] = (
        await tx.execute<{ p: string | null; e: boolean }>(
          sql`select gateway_provider as p, gateway_enabled as e from fee_settings`,
        )
      ).rows;
      const gw = this.gateways.get(s?.p);
      return {
        provider: s?.p ?? null,
        enabled: s?.e ?? false,
        available: Boolean((await this.usable(tx, a.institutionId)).gw),
        // Which credentials this provider needs, and which are stored (never their values).
        credentialKeys: gw?.credentialKeys ?? [],
        credentials: s?.p ? await this.secrets.describe(tx, s.p) : [],
        // What to give the provider as the notification address for this institute.
        webhookPath: s?.p ? `/v1/payments/webhooks/${s.p}/${a.institutionId}` : null,
        providers: this.gateways.providers(),
      };
    });
  }

  setSettings(a: Actor, i: { provider: string | null; enabled: boolean }) {
    return this.tenant(a, async (tx) => {
      if (i.provider && !this.gateways.get(i.provider))
        throw new AppError('VALIDATION_FAILED', [
          { path: 'provider', message: 'that provider is not available (yet) in this environment' },
        ]);
      if (i.enabled && !i.provider)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'provider', message: 'choose a provider first' },
        ]);
      const chosen = this.gateways.get(i.provider);
      if (i.enabled && chosen && (await this.credentials(tx, a.institutionId, chosen)) === null)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'provider', message: "store the provider's credentials first" },
        ]);
      await tx.execute(sql`
        insert into fee_settings (institution_id, gateway_provider, gateway_enabled)
        values (${a.institutionId}, ${i.provider}, ${i.enabled})
        on conflict (institution_id) do update set gateway_provider = excluded.gateway_provider,
          gateway_enabled = excluded.gateway_enabled, updated_at = now()`);
      await this.audit(tx, a, 'fees.gateway_set', undefined, undefined, {
        provider: i.provider,
        enabled: i.enabled,
      });
    });
  }

  /** Stores one credential of a provider that is built here. The value is encrypted and never shown again. */
  setCredential(a: Actor, provider: string, keyName: string, value: string) {
    const gw = this.gateways.get(provider);
    if (!gw || !gw.credentialKeys.includes(keyName))
      throw new AppError('VALIDATION_FAILED', [
        { path: 'keyName', message: 'that provider does not use this credential' },
      ]);
    return this.tenant(a, (tx) => this.secrets.set(tx, a, provider, keyName, value));
  }

  /** What families see: Pay online is offered only when a provider is configured, switched on and has its credentials. */
  availability(a: Actor) {
    return this.tenant(a, async (tx) => {
      const { gw } = await this.usable(tx, a.institutionId);
      return { available: Boolean(gw), sandbox: gw?.sandbox ?? false, provider: gw?.label ?? null };
    });
  }

  /** Online attempts, newest first, for the people who watch collections. */
  list(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<
          IntentRow & {
            voucher_no: number;
            student: string;
            receipt_no: number | null;
            created_at: string;
          }
        >(sql`
          select ${INTENT}, v.voucher_no, su.display_name as student, r.receipt_no, i.created_at::text as created_at
          from payment_intents i join fee_vouchers v on v.id = i.voucher_id join users su on su.id = i.student_user_id
          left join fee_receipts r on r.id = i.receipt_id order by i.created_at desc limit 300`)
      ).rows.map((i) => ({ ...this.shape(i), studentName: i.student, createdAt: i.created_at })),
    );
  }

  // ── Family: start a payment ────────────────────────────────────────────
  async createIntent(
    a: Actor,
    studentIds: string[],
    voucherId: string,
    i: { amountMinor?: number; idempotencyKey: string },
  ) {
    if (!studentIds.length) throw new AppError('RESOURCE_NOT_FOUND');
    const made = await this.tenant(a, async (tx) => {
      const { gw, credentials } = await this.usable(tx, a.institutionId);
      if (!gw) throw new AppError('PAYMENT_GATEWAY_NOT_AVAILABLE');
      // Two taps with one key queue here; the second finds the first one's intent.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`pay-intent:${a.institutionId}:${i.idempotencyKey}`}, 0))`,
      );
      const [old] = (
        await tx.execute<IntentRow>(
          sql`select ${INTENT} from payment_intents i where i.idempotency_key = ${i.idempotencyKey}`,
        )
      ).rows;
      if (old) {
        if (old.voucher_id !== voucherId || old.payer_user_id !== a.userId)
          throw new AppError('RESOURCE_CONFLICT');
        const v = (
          await tx.execute<{ title: string; voucher_no: number }>(
            sql`select title, voucher_no from fee_vouchers where id = ${voucherId}`,
          )
        ).rows[0];
        // Still "created": the first call has not got its checkout yet (or died); this call finishes it.
        return {
          intent: old,
          fresh: old.status === 'created',
          title: v?.title ?? '',
          voucherNo: v?.voucher_no ?? 0,
          payer: '',
          credentials,
        };
      }
      await tx.execute(sql`select 1 from fee_vouchers where id = ${voucherId} for update`);
      const [v] = (
        await tx.execute<{
          student_user_id: string;
          campus_id: string;
          title: string;
          voucher_no: number;
          balance_minor: number;
        }>(sql`
          select v.student_user_id, v.campus_id, v.title, v.voucher_no, b.balance_minor
          from fee_vouchers v join fee_voucher_balances b on b.id = v.id
          where v.id = ${voucherId} and v.student_user_id in (${inList(studentIds)})`)
      ).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      const amount = i.amountMinor ?? v.balance_minor;
      if (amount <= 0 || amount > v.balance_minor) throw new AppError('FEE_OVERPAYMENT');
      const [row] = (
        await tx.execute<IntentRow>(sql`
          insert into payment_intents (institution_id, campus_id, voucher_id, student_user_id, payer_user_id, amount_minor,
            provider, idempotency_key, expires_at)
          values (${a.institutionId}, ${v.campus_id}, ${voucherId}, ${v.student_user_id}, ${a.userId}, ${amount},
            ${gw.key}, ${i.idempotencyKey}, now() + make_interval(mins => ${INTENT_MINUTES}))
          returning id, status, voucher_id, student_user_id, payer_user_id, amount_minor, provider, provider_ref, checkout_url,
            receipt_id, failure_reason, expires_at::text as expires_at, institution_id`)
      ).rows;
      const [me] = (
        await tx.execute<{ name: string }>(
          sql`select display_name as name from users where id = ${a.userId}`,
        )
      ).rows;
      await this.audit(tx, a, 'fees.online_payment_started', 'fee_voucher', voucherId, {
        voucherNo: v.voucher_no,
        amountMinor: amount,
        provider: gw.key,
      });
      return {
        intent: row as IntentRow,
        fresh: true,
        title: v.title,
        voucherNo: v.voucher_no,
        payer: me?.name ?? '',
        credentials,
      };
    });
    if (!made.fresh) return this.shape(made.intent);
    // The provider is called with no database transaction open.
    const gw = this.gateways.get(made.intent.provider);
    if (!gw) throw new AppError('PAYMENT_GATEWAY_NOT_AVAILABLE');
    try {
      const co = await gw.createCheckout({
        intentId: made.intent.id,
        amountMinor: made.intent.amount_minor,
        description: `${made.title} (voucher ${made.voucherNo})`,
        payerName: made.payer ?? '',
        returnUrl: `${this.env.WEB_ORIGINS[0] ?? ''}/fees`,
        credentials: made.credentials,
      });
      return this.tenant(a, async (tx) => {
        const [u] = (
          await tx.execute<IntentRow>(sql`
            update payment_intents i set status = 'pending', provider_ref = ${co.providerRef}, checkout_url = ${co.checkoutUrl}, updated_at = now()
            where i.id = ${made.intent.id} and i.status = 'created'
            returning ${INTENT}`)
        ).rows;
        if (u) return this.shape(u);
        // A parallel call with the same key got there first.
        const [now] = (
          await tx.execute<IntentRow>(
            sql`select ${INTENT} from payment_intents i where i.id = ${made.intent.id}`,
          )
        ).rows;
        return this.shape(now as IntentRow);
      });
    } catch (e) {
      await this.tenant(a, (tx) =>
        tx.execute(
          sql`update payment_intents set status = 'failed', failure_reason = 'the provider could not start the payment', updated_at = now() where id = ${made.intent.id} and status = 'created'`,
        ),
      );
      if (e instanceof AppError) throw e;
      throw new AppError('SERVICE_UNAVAILABLE');
    }
  }

  /** One attempt, for the family that made it. */
  intent(a: Actor, studentIds: string[], id: string) {
    if (!studentIds.length) throw new AppError('RESOURCE_NOT_FOUND');
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<
          IntentRow & { voucher_no: number; receipt_no: number | null; title: string }
        >(sql`
          select ${INTENT}, v.voucher_no, v.title, r.receipt_no from payment_intents i join fee_vouchers v on v.id = i.voucher_id
          left join fee_receipts r on r.id = i.receipt_id
          where i.id = ${id} and i.student_user_id in (${inList(studentIds)})`)
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      return { ...this.shape(r), title: r.title };
    });
  }

  /**
   * Sandbox only: stands in for the provider. Builds the signed notification the provider would send
   * and feeds it to the very same handler the public webhook route uses.
   */
  async sandboxComplete(a: Actor, studentIds: string[], id: string, outcome: 'success' | 'fail') {
    const sandbox = this.gateways.sandbox;
    if (!sandbox || this.env.NODE_ENV === 'production') throw new AppError('RESOURCE_NOT_FOUND');
    const it = await this.intent(a, studentIds, id);
    if (it.provider !== 'sandbox') throw new AppError('RESOURCE_NOT_FOUND');
    const [ref] = (
      await this.tenant(a, (tx) =>
        tx.execute<{ provider_ref: string }>(
          sql`select provider_ref from payment_intents where id = ${id}`,
        ),
      )
    ).rows;
    const body = Buffer.from(
      JSON.stringify({
        id: `evt_${randomUUID()}`,
        type: outcome === 'success' ? 'payment.succeeded' : 'payment.failed',
        providerRef: ref?.provider_ref,
        amountMinor: it.amountMinor,
        createdAt: Math.floor(Date.now() / 1000),
        reason: outcome === 'fail' ? 'The test payment was declined' : undefined,
      }),
    );
    await this.handleWebhook('sandbox', a.institutionId, {
      headers: { 'x-sandbox-signature': sandbox.sign(body) },
      body,
    });
    return this.intent(a, studentIds, id);
  }

  // ── Provider notifications (public route) ──────────────────────────────
  /**
   * A provider says a payment succeeded or failed. Verified (signature, then freshness) before anything is
   * believed; an event id already seen is acknowledged and ignored; the receipt is made in the same
   * transaction as the event is recorded, so "recorded" and "applied" can never disagree.
   */
  async handleWebhook(
    providerKey: string,
    institutionId: string,
    raw: RawWebhook,
  ): Promise<{ ok: true; outcome: string }> {
    const gw = this.gateways.get(providerKey);
    if (!gw) throw new AppError('RESOURCE_NOT_FOUND');
    return this.db.withTenant({ tenantId: institutionId, campus: ALL_CAMPUSES }, async (tx) => {
      // The institute comes from the callback URL; its own credentials check the signature.
      const credentials = await this.credentials(tx, institutionId, gw);
      if (!credentials) throw new AppError('PAYMENT_WEBHOOK_REJECTED');
      const ev: GatewayEvent = gw.readWebhook(raw, credentials);
      const [it] = (
        await tx.execute<IntentRow>(sql`
          select ${INTENT} from payment_intents i
          where i.provider = ${providerKey} and i.provider_ref = ${ev.providerRef} for update`)
      ).rows;
      // A correctly signed event for a payment we never started is acknowledged and dropped (and not
      // recorded: it must not use up an event id that belongs to another institute's payment).
      if (!it) return { ok: true as const, outcome: 'ignored' };
      // The intent row is locked, so two deliveries of one event are handled one after the other.
      const seen = await recordWebhookEvent(tx, {
        institutionId,
        provider: providerKey,
        eventId: ev.eventId,
        eventType: ev.type,
        payload: { providerRef: ev.providerRef, amountMinor: ev.amountMinor, type: ev.type },
      });
      if (!seen.first) return { ok: true as const, outcome: 'duplicate' };
      let outcome: 'applied' | 'ignored' | 'failed' = 'ignored';
      let detail: string | null = null;
      if (it.status === 'succeeded') {
        detail = 'the payment was already received';
      } else if (ev.type === 'payment.failed') {
        await tx.execute(
          sql`update payment_intents set status = 'failed', failure_reason = ${ev.reason ?? 'the provider declined the payment'}, updated_at = now() where id = ${it.id} and status in ('created', 'pending')`,
        );
        outcome = 'applied';
        detail = ev.reason ?? null;
      } else if (ev.amountMinor !== it.amount_minor) {
        outcome = 'failed';
        detail = 'the amount paid is not the amount asked for; it was not recorded';
      } else {
        const [b] = (
          await tx.execute<{ balance_minor: number }>(
            sql`select balance_minor from fee_voucher_balances where id = ${it.voucher_id}`,
          )
        ).rows;
        if ((b?.balance_minor ?? 0) < it.amount_minor) {
          outcome = 'failed';
          detail =
            'the voucher no longer owes this amount; the money needs a manual refund at the provider';
        } else {
          const r = await recordPayments(
            tx,
            { institutionId: it.institution_id, userId: it.payer_user_id },
            {
              studentUserId: it.student_user_id,
              allocations: [{ voucherId: it.voucher_id, amountMinor: it.amount_minor }],
              receivedOn: await todayFor(tx),
              method: 'online',
              reference: ev.providerRef,
              source: 'online',
              idempotencyKey: it.id,
            },
          );
          await tx.execute(
            sql`update payment_intents set status = 'succeeded', receipt_id = ${r.receiptId}, updated_at = now() where id = ${it.id}`,
          );
          outcome = 'applied';
        }
      }
      await tx.execute(sql`
        insert into payment_events (institution_id, intent_id, provider, event_id, type, outcome, detail, payload)
        values (${it.institution_id}, ${it.id}, ${providerKey}, ${ev.eventId}, ${ev.type}, ${outcome}, ${detail},
          ${JSON.stringify({ providerRef: ev.providerRef, amountMinor: ev.amountMinor, type: ev.type })}::jsonb)`);
      await markWebhookProcessed(tx, seen.id as string);
      const what = outcome === 'applied' && ev.type === 'payment.succeeded' ? 'received' : outcome;
      await recordAudit(tx, {
        institutionId: it.institution_id,
        actorUserId: it.payer_user_id,
        action: `fees.online_payment_${what}`,
        entityType: 'payment_intent',
        entityId: it.id,
        meta: { provider: providerKey, eventId: ev.eventId, detail },
      });
      return { ok: true as const, outcome };
    });
  }
}
