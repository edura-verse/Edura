import { sql } from 'drizzle-orm';
import type { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, type Db, type Tx } from '../../../platform/db/db.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import {
  backoffMs,
  type ExternalChannel,
  MAX_ATTEMPTS,
  ProviderError,
  UNKNOWN_AFTER_MS,
} from '../domain/delivery.js';
import { toInternational } from '../domain/phone.js';
import { completeCampaigns, startCampaign } from './campaign-runner.js';
import { type AdapterEnv, resolveAdapter } from './channels/registry.js';
import type { ChannelAdapter } from './channels/types.js';
import { wakeDispatcher } from './notify.js';
import type { SecretsPort } from './ports.js';

export interface DispatchDeps {
  db: Db;
  box: SecretBox;
  secrets: SecretsPort;
  env: AdapterEnv;
  /** Waits between sends to stay under a provider's rate. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
}

export interface DispatchResult {
  started: number;
  claimed: number;
  sent: number;
  delivered: number;
  retrying: number;
  failed: number;
  skipped: number;
}

const BATCH = 25;
/** A claim is held this long; a worker that dies mid-send leaves it to expire. Longer than a batch (25 x 10 s timeout). */
const LEASE_MS = 10 * 60_000;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Claimed = {
  notification_id: string;
  channel: ExternalChannel;
  attempts: number;
  idempotency_key: string;
  rendered: {
    subject?: string;
    text: string;
    template?: { name: string; language: string; params: string[] };
  };
  user_id: string;
  provider: string | null;
};

type Outcome =
  | { kind: 'sent'; ref: string; receipt?: 'delivered' | 'failed' }
  | { kind: 'retry'; error: string }
  | { kind: 'failed'; error: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'not_configured'; error: string };

/**
 * One pass for one institute: start scheduled campaigns that are due, claim queued deliveries,
 * send them, record what happened, and ask to be woken again when something is still waiting.
 *
 * Safe to run in two workers at once: a delivery is claimed with FOR UPDATE SKIP LOCKED and a
 * committed lease before anything is sent, and a campaign is started under a row lock.
 * `asOf` is "now" (tests move it to step through backoff without waiting).
 */
export async function dispatchTenant(
  deps: DispatchDeps,
  institutionId: string,
  opts: { asOf?: Date; signal?: AbortSignal } = {},
): Promise<DispatchResult> {
  const asOf = opts.asOf ?? new Date();
  const ctx = { tenantId: institutionId, campus: ALL_CAMPUSES };
  const r: DispatchResult = {
    started: 0,
    claimed: 0,
    sent: 0,
    delivered: 0,
    retrying: 0,
    failed: 0,
    skipped: 0,
  };
  const sleep = deps.sleep ?? defaultSleep;

  await deps.db.withTenant(ctx, (tx) => maintenance(tx, asOf));
  r.started = await startDueCampaigns(deps, institutionId, asOf);

  for (let round = 0; round < 200 && !opts.signal?.aborted; round++) {
    const claimed = await deps.db.withTenant(ctx, (tx) => claim(tx, asOf));
    if (!claimed.length) break;
    r.claimed += claimed.length;
    const outcomes = await sendBatch(deps, institutionId, claimed, sleep);
    await deps.db.withTenant(ctx, async (tx) => {
      for (const [c, o] of outcomes) await record(tx, c, o, asOf, r);
    });
  }

  await deps.db.withTenant(ctx, async (tx) => {
    await completeCampaigns(tx);
    const next = await nextWake(tx, asOf);
    if (next) await wakeDispatcher(tx, institutionId, next);
  });
  return r;
}

async function startDueCampaigns(deps: DispatchDeps, institutionId: string, asOf: Date) {
  const ctx = { tenantId: institutionId, campus: ALL_CAMPUSES };
  let n = 0;
  for (let i = 0; i < 100; i++) {
    const started = await deps.db.withTenant(ctx, async (tx) => {
      // The row lock is taken by startCampaign; skip locked here keeps two workers off the same campaign.
      const due = (
        await tx.execute<{ id: string }>(sql`
          select id from message_campaigns where status = 'scheduled' and scheduled_at <= ${asOf.toISOString()}
          order by scheduled_at limit 1 for update skip locked`)
      ).rows[0];
      if (!due) return null;
      return (await startCampaign(tx, due.id, ['scheduled'])) ?? { recipients: 0 };
    });
    if (!started) break;
    n++;
  }
  return n;
}

/** Expired leases (a worker died mid-send) and sent messages that never got a receipt. */
async function maintenance(tx: Tx, asOf: Date) {
  const t = asOf.toISOString();
  // Crashed mid-send. A provider that honours our idempotency key can simply be asked again;
  // for the others we cannot know whether it went out, so it becomes "unknown" rather than risk sending twice.
  await tx.execute(sql`
    update notification_deliveries set locked_until = null, updated_at = now()
    where status = 'queued' and locked_until is not null and locked_until <= ${t}::timestamptz
      and (provider = 'resend' or (provider = 'sandbox' and channel = 'email')) and attempts < ${MAX_ATTEMPTS}`);
  await tx.execute(sql`
    update notification_deliveries
    set status = case when provider = 'resend' or (provider = 'sandbox' and channel = 'email') then 'failed' else 'unknown' end,
      error = case when provider = 'resend' or (provider = 'sandbox' and channel = 'email') then 'Gave up after repeated attempts.'
        else 'The worker stopped while sending this; it was not sent again, to avoid sending it twice.' end,
      locked_until = null, updated_at = now()
    where status = 'queued' and locked_until is not null and locked_until <= ${t}::timestamptz`);
  await tx.execute(sql`
    update notification_deliveries set status = 'unknown', error = 'No delivery receipt arrived.', updated_at = now()
    where status = 'sent' and (
      (channel = 'email' and sent_at <= ${t}::timestamptz - make_interval(secs => ${UNKNOWN_AFTER_MS.email / 1000})) or
      (channel = 'sms' and sent_at <= ${t}::timestamptz - make_interval(secs => ${UNKNOWN_AFTER_MS.sms / 1000})) or
      (channel = 'whatsapp' and sent_at <= ${t}::timestamptz - make_interval(secs => ${UNKNOWN_AFTER_MS.whatsapp / 1000})))`);
}

async function claim(tx: Tx, asOf: Date): Promise<Claimed[]> {
  const t = asOf.toISOString();
  return (
    await tx.execute<Claimed>(sql`
      with due as (
        select notification_id, channel from notification_deliveries
        where status = 'queued' and channel <> 'in_app' and next_attempt_at <= ${t}::timestamptz and locked_until is null
        order by next_attempt_at, notification_id, channel limit ${BATCH} for update skip locked)
      update notification_deliveries d
      set locked_until = ${t}::timestamptz + make_interval(secs => ${LEASE_MS / 1000}), attempts = d.attempts + 1, updated_at = now()
      from due where d.notification_id = due.notification_id and d.channel = due.channel
      returning d.notification_id, d.channel, d.attempts, d.idempotency_key, d.rendered, d.provider,
        (select n.recipient_user_id from notifications n where n.id = d.notification_id) as user_id`)
  ).rows;
}

/** Sends outside any transaction (slow network calls must not hold locks). Returns what happened to each. */
async function sendBatch(
  deps: DispatchDeps,
  institutionId: string,
  claimed: Claimed[],
  sleep: (ms: number) => Promise<void>,
): Promise<[Claimed, Outcome][]> {
  const ctx = { tenantId: institutionId, campus: ALL_CAMPUSES };
  const out: [Claimed, Outcome][] = [];
  const plan = await deps.db.withTenant(ctx, (tx) => currentPlan(tx, institutionId));
  const adapters = new Map<ExternalChannel, { adapter?: ChannelAdapter; problem?: string }>();
  for (const ch of new Set(claimed.map((c) => c.channel)))
    adapters.set(
      ch,
      plan.features.includes('comms_channels')
        ? await deps.db.withTenant(ctx, (tx) =>
            resolveAdapter(tx, deps.secrets, deps.env, institutionId, ch),
          )
        : { problem: 'Your plan does not include external channels.' },
    );
  const contacts = await deps.db.withTenant(ctx, (tx) =>
    contactsOf(
      tx,
      claimed.map((c) => c.user_id),
    ),
  );
  for (const c of claimed) {
    const a = adapters.get(c.channel);
    if (!a?.adapter) {
      out.push([c, { kind: 'not_configured', error: a?.problem ?? 'No provider.' }]);
      continue;
    }
    const k = contacts.get(c.user_id);
    let to: string | undefined;
    if (c.channel === 'email') to = k?.email?.trim() || undefined;
    else {
      const raw = k?.phone
        ? deps.box.openPii(k.phone, institutionId, k.phoneOwner as string)
        : undefined;
      if (raw && !toInternational(raw)) {
        out.push([c, { kind: 'skipped', reason: 'invalid_phone' }]);
        continue;
      }
      to = toInternational(raw);
    }
    if (!to) {
      out.push([c, { kind: 'skipped', reason: 'no_contact' }]);
      continue;
    }
    try {
      const sent = await a.adapter.send({
        to,
        subject: c.rendered.subject,
        text: c.rendered.text,
        idempotencyKey: c.idempotency_key,
        template: c.rendered.template,
      });
      out.push([c, { kind: 'sent', ref: sent.providerRef, receipt: sent.receipt }]);
    } catch (e) {
      const retryable = e instanceof ProviderError ? e.retryable : true;
      const msg = e instanceof Error ? e.message.slice(0, 300) : 'send failed';
      out.push([
        c,
        retryable && c.attempts < MAX_ATTEMPTS
          ? { kind: 'retry', error: msg }
          : { kind: 'failed', error: msg },
      ]);
    }
    await sleep(Math.ceil(1000 / a.adapter.ratePerSecond));
  }
  return out;
}

type Contact = { email: string | null; phone: string | null; phoneOwner: string };

/** Email and the sealed phone of each person (opened one at a time, only for the message being sent). */
async function contactsOf(tx: Tx, userIds: string[]): Promise<Map<string, Contact>> {
  const rows = (
    await tx.execute<{ id: string; email: string | null; phone: string | null }>(sql`
      select u.id, u.email,
        coalesce((select nullif(phone, '') from guardians g where g.user_id = u.id),
                 (select nullif(phone, '') from students s where s.user_id = u.id),
                 (select nullif(phone, '') from staff_profiles p where p.user_id = u.id)) as phone
      from users u where u.id = any(array(select jsonb_array_elements_text(${JSON.stringify([...new Set(userIds)])}::jsonb)::uuid))`)
  ).rows;
  return new Map(rows.map((r) => [r.id, { email: r.email, phone: r.phone, phoneOwner: r.id }]));
}

async function record(tx: Tx, c: Claimed, o: Outcome, asOf: Date, r: DispatchResult) {
  const t = asOf.toISOString();
  const where = sql`where notification_id = ${c.notification_id} and channel = ${c.channel} and status = 'queued'`;
  if (o.kind === 'sent') {
    r.sent++;
    await tx.execute(sql`
      update notification_deliveries set status = 'sent', provider_ref = ${o.ref}, sent_at = ${t}::timestamptz, locked_until = null,
        error = null, updated_at = now() ${where}`);
    if (o.receipt) {
      await applyReceipt(tx, {
        provider: c.provider as string,
        ref: o.ref,
        status: o.receipt,
        at: asOf,
      });
      if (o.receipt === 'delivered') r.delivered++;
    }
  } else if (o.kind === 'retry') {
    r.retrying++;
    await tx.execute(sql`
      update notification_deliveries set locked_until = null, error = ${o.error},
        next_attempt_at = ${t}::timestamptz + make_interval(secs => ${backoffMs(c.attempts) / 1000}), updated_at = now() ${where}`);
  } else if (o.kind === 'failed') {
    r.failed++;
    await tx.execute(sql`
      update notification_deliveries set status = 'failed', locked_until = null, error = ${o.error}, updated_at = now() ${where}`);
  } else if (o.kind === 'skipped') {
    r.skipped++;
    await tx.execute(sql`
      update notification_deliveries set status = 'skipped', locked_until = null, error = ${o.reason}, updated_at = now() ${where}`);
  } else {
    await tx.execute(sql`
      update notification_deliveries set status = 'not_configured', locked_until = null, error = ${o.error}, updated_at = now() ${where}`);
  }
}

/**
 * A provider's delivery receipt. Only this (or the sandbox's simulated one) makes a delivery
 * "delivered". A late receipt may settle a delivery that already went "unknown".
 * Returns false when no delivery carries that provider reference (the caller should answer so the provider retries).
 */
export async function applyReceipt(
  tx: Tx,
  e: { provider: string; ref: string; status: 'delivered' | 'failed'; at: Date; error?: string },
): Promise<boolean> {
  const t = e.at.toISOString();
  const r =
    e.status === 'delivered'
      ? await tx.execute(sql`
          update notification_deliveries set status = 'delivered', delivered_at = ${t}::timestamptz, error = null, updated_at = now()
          where provider = ${e.provider} and provider_ref = ${e.ref} and status in ('sent', 'unknown')`)
      : await tx.execute(sql`
          update notification_deliveries set status = 'failed', error = ${e.error ?? 'The provider reported a failure.'}, updated_at = now()
          where provider = ${e.provider} and provider_ref = ${e.ref} and status in ('sent', 'unknown')`);
  if (r.rowCount) return true;
  // Already settled (a repeat of the same receipt) counts as handled; an unknown reference does not.
  const known = await tx.execute(
    sql`select 1 from notification_deliveries where provider = ${e.provider} and provider_ref = ${e.ref}`,
  );
  return known.rows.length > 0;
}

/** When the dispatcher next has something to do: a queued retry, or a "sent" message due to turn unknown. */
async function nextWake(tx: Tx, asOf: Date): Promise<Date | null> {
  const r = (
    await tx.execute<{ at: string | null }>(sql`
      select least(
        (select min(next_attempt_at) from notification_deliveries where status = 'queued' and channel <> 'in_app' and locked_until is null),
        (select min(sent_at + case channel when 'sms' then interval '6 hours' else interval '24 hours' end)
           from notification_deliveries where status = 'sent'),
        (select min(scheduled_at) from message_campaigns where status = 'scheduled'),
        (select min(locked_until) from notification_deliveries where status = 'queued' and locked_until is not null)
      )::text as at`)
  ).rows[0]?.at;
  if (!r) return null;
  const at = new Date(r);
  return at.getTime() < asOf.getTime() ? new Date(asOf.getTime() + 1000) : at;
}
