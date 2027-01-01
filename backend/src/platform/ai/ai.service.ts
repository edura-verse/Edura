import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { TtlCache } from '../cache/ttl-cache.js';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { ALL_CAMPUSES, Db } from '../db/db.js';
import { RateLimiter } from '../http/rate-limit.js';
import { AiError, type AiErrorCode, converse, costMicroUsd, priceOf } from './bedrock.js';
import { ModelChain } from './chain.js';
import { geminiCall } from './gemini.js';

export interface AiAsk {
  /** Which part of Edura is asking (`rahbar`, ...): usage and cost are reported per feature. */
  feature: string;
  /** Who is asking (the school): each gets only a share of the limits below, see TENANT_SHARE. */
  tenant: string;
  system?: string;
  user: string;
  /** Never above the feature's ceiling (AI_MAX_OUTPUT_TOKENS; AI_GENERATION_MAX_OUTPUT_TOKENS for `teacher.*`). */
  maxTokens?: number;
  /** os-s9: 0 (default) answers the same question the same way; more is more varied. */
  temperature?: number;
  /** os-s9: skip the cache both ways (a regenerate or a retry must not be handed an old or unchecked answer). */
  fresh?: boolean;
  /** How long to wait for the model; default AI_TIMEOUT_MS (AI_GENERATION_TIMEOUT_MS for `teacher.*`), never above the latter. */
  timeoutMs?: number;
  /** os-s9: this call counts against the institute's monthly quota of N generations (kept in the database). */
  monthlyQuota?: number;
}

/** Why a call was not made or did not succeed. */
export type AiRefusalReason =
  | 'off'
  | 'paused'
  | 'too_long'
  | 'tenant_budget'
  | 'budget'
  | 'quota'
  | 'rate'
  | 'provider';

interface AiRefusal {
  reason: AiRefusalReason;
  message: string;
}

/** Thrown by `generate`; `complete` turns it into null. The message is safe to log. */
export class AiRefused extends Error {
  constructor(
    readonly reason: AiRefusalReason,
    message: string,
  ) {
    super(message);
  }
}

export interface AiReply {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  /** Answered from the cache: no call, no cost. */
  cached: boolean;
}

const MINUTE = 60_000;
/** One tenant may use at most 1/TENANT_SHARE of the per-minute calls and of the daily budget. */
const TENANT_SHARE = 4;
/** The same question to the same model gets the same answer for this long, at no cost. */
const CACHE_MS = 6 * 60 * MINUTE;
/** About 6,000 tokens. A prompt this long is a bug in the caller, not a question. */
const MAX_PROMPT_CHARS = 24_000;
/** A generation may carry the text of a teacher's PDF (`SOURCE_MAX_CHARS`) with its instructions. */
const MAX_GENERATION_PROMPT_CHARS = 60_000;
/** After a failure, how long nothing is sent: a wrong key or model must not slow every request. */
const PAUSE_MS: Record<AiErrorCode, number> = {
  auth: 5 * MINUTE,
  model: 5 * MINUTE,
  timeout: MINUTE,
  throttled: MINUTE / 2,
  unavailable: MINUTE / 2,
};

type Count = 'requests' | 'cache_hits' | 'errors' | 'blocked';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Features of the AI teacher suite: long answers, their own ceilings, counted against the quota. */
export const isGeneration = (feature: string) => feature.startsWith('teacher.');
type Delta = Partial<Record<Count | 'input_tokens' | 'output_tokens' | 'cost_micro_usd', number>>;

/**
 * The one door to a language model for every module. It owns the provider, the model, the limits
 * and the usage record, so a module only says what it wants answered.
 *
 * `complete` returns null whenever there is no answer to give: AI switched off, a limit reached, or
 * the provider failed. Callers must always have a path without AI; the reason is logged here.
 * `generate` (os-s9) gives the same answer but throws AiRefused with the reason, for callers that
 * must tell a person why (the AI teacher suite).
 */
@Injectable()
export class AiService {
  private readonly log = new Logger('ai');
  private readonly cache = new TtlCache<string>(CACHE_MS, 5_000);
  private readonly inflight = new Map<string, Promise<AiReply>>();
  private readonly perMinute: RateLimiter;
  private readonly tenantMinute: RateLimiter;
  /** Each tenant's estimated spend today (UTC), in micro-USD. Reloaded from ai_usage_tenant every minute. */
  private tenantSpent = {
    utcDay: '',
    byTenant: new Map<string, { cost: number; at: number }>(),
  };
  /** Set with AI_PROVIDER=gemini: the models tried in turn, the next one taking over when one is full. */
  private readonly chain?: ModelChain;
  private pausedUntil = 0;
  private lastLimitLog = 0;
  private spent?: { day: number; month: number; utcDay: string; at: number };

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(Db) private readonly db: Db,
  ) {
    this.perMinute = new RateLimiter(env.AI_MAX_REQUESTS_PER_MINUTE, MINUTE);
    this.tenantMinute = new RateLimiter(
      Math.ceil(env.AI_MAX_REQUESTS_PER_MINUTE / TENANT_SHARE),
      MINUTE,
    );
    if (env.AI_PROVIDER === 'gemini')
      this.chain = new ModelChain(env.AI_MODELS, geminiCall(env.GEMINI_API_KEY as string), {
        log: (m) => this.log.warn(m),
      });
  }

  get enabled(): boolean {
    return this.env.AI_PROVIDER !== 'off';
  }

  /**
   * Estimated list price of a model, USD per million tokens. Gemini's free tier cannot charge
   * anything, so it is free unless AI_PRICE_USD_PER_MTOK is set (a paid key).
   */
  private priceFor(model: string): [number, number] {
    return this.chain
      ? (this.env.AI_PRICE_USD_PER_MTOK ?? [0, 0])
      : priceOf(model, this.env.AI_PRICE_USD_PER_MTOK);
  }

  /** The most a single answer of this feature may run to. Rahbar stays at 300; generations get more. */
  outputCap(feature: string): number {
    return isGeneration(feature)
      ? this.env.AI_GENERATION_MAX_OUTPUT_TOKENS
      : this.env.AI_MAX_OUTPUT_TOKENS;
  }

  async complete(ask: AiAsk): Promise<string | null> {
    try {
      return (await this.generate(ask)).text;
    } catch (e) {
      if (e instanceof AiRefused) return null;
      throw e;
    }
  }

  generate(ask: AiAsk): Promise<AiReply> {
    if (!this.enabled) return Promise.reject(new AiRefused('off', 'AI is switched off'));
    // With the chain, "the model" is whichever answers: rows that no model answered are kept under "gemini".
    const model = this.chain ? 'gemini' : this.env.AI_MODEL;
    const cap = this.outputCap(ask.feature);
    const maxTokens = Math.min(ask.maxTokens ?? cap, cap);
    const temperature = ask.temperature ?? 0;
    if (ask.fresh) return this.run(ask, model, maxTokens, temperature, '');
    const key = createHash('sha256')
      .update(JSON.stringify([model, ask.system ?? '', ask.user, maxTokens, temperature]))
      .digest('base64');
    // The same question arriving twice at once is one call.
    const running = this.inflight.get(key);
    if (running) return running;
    const p = this.run(ask, model, maxTokens, temperature, key).finally(() =>
      this.inflight.delete(key),
    );
    this.inflight.set(key, p);
    return p;
  }

  private async run(
    ask: AiAsk,
    model: string,
    maxTokens: number,
    temperature: number,
    key: string,
  ): Promise<AiReply> {
    const cached = key ? this.cache.get(key) : undefined;
    if (cached !== undefined) {
      await this.record(ask, model, 'cache_hits');
      return {
        text: cached,
        model,
        inputTokens: 0,
        outputTokens: 0,
        costMicroUsd: 0,
        cached: true,
      };
    }
    const refuse = async (r: AiRefusal): Promise<never> => {
      if (Date.now() - this.lastLimitLog > 10 * MINUTE) {
        this.lastLimitLog = Date.now();
        this.log.warn(`not calling the model (${ask.feature}): ${r.message}`);
      }
      await this.record(ask, model, 'blocked');
      throw new AiRefused(r.reason, r.message);
    };
    const before = await this.refusalBefore(ask);
    if (before) return refuse(before);
    // The quota is reserved in the database before the call, so two calls at once cannot both take
    // the last place; a call that fails gives its place back.
    const reserved = ask.monthlyQuota !== undefined && UUID_RE.test(ask.tenant);
    if (reserved && !(await this.reserve(ask.tenant, ask.feature, ask.monthlyQuota as number)))
      return refuse({
        reason: 'quota',
        message: `this institute's monthly quota of ${ask.monthlyQuota} generations is used`,
      });
    const limited = this.refusalLimits(ask);
    if (limited) {
      if (reserved) await this.bump(ask.tenant, ask.feature, { requests: -1 });
      return refuse(limited);
    }
    try {
      const timeoutMs = Math.min(
        ask.timeoutMs ??
          (isGeneration(ask.feature) ? this.env.AI_GENERATION_TIMEOUT_MS : this.env.AI_TIMEOUT_MS),
        this.env.AI_GENERATION_TIMEOUT_MS,
      );
      const r = this.chain
        ? await this.chain.complete(
            { system: ask.system, user: ask.user, maxTokens, temperature },
            timeoutMs,
          )
        : await converse(
            {
              region: this.env.AWS_BEDROCK_REGION,
              apiKey: this.env.AWS_BEARER_TOKEN_BEDROCK as string,
              timeoutMs,
            },
            { model, system: ask.system, user: ask.user, maxTokens, temperature },
          );
      const cost = costMicroUsd(r.inputTokens, r.outputTokens, this.priceFor(r.model));
      if (this.spent) {
        this.spent.day += cost;
        this.spent.month += cost;
      }
      const t = this.tenantSpent.byTenant.get(ask.tenant);
      if (t) t.cost += cost;
      await this.record(ask, r.model, 'requests', r.inputTokens, r.outputTokens, cost, reserved);
      if (key) this.cache.set(key, r.text);
      return {
        text: r.text,
        model: r.model,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        costMicroUsd: cost,
        cached: false,
      };
    } catch (e) {
      const code: AiErrorCode = e instanceof AiError ? e.code : 'unavailable';
      this.pausedUntil = Date.now() + PAUSE_MS[code];
      this.log.warn(
        `${ask.feature}: ${code}: ${(e as Error).message} (paused ${PAUSE_MS[code] / 1000} s)`,
      );
      if (reserved) await this.bump(ask.tenant, ask.feature, { requests: -1 });
      await this.record(ask, model, 'errors');
      throw new AiRefused('provider', `the provider failed (${code})`);
    }
  }

  /** Why this call must not be made, if there is a reason. Nothing here uses up a limit. */
  private async refusalBefore(ask: AiAsk): Promise<AiRefusal | undefined> {
    if (Date.now() < this.pausedUntil)
      return { reason: 'paused', message: 'paused after a provider error' };
    const most = isGeneration(ask.feature) ? MAX_GENERATION_PROMPT_CHARS : MAX_PROMPT_CHARS;
    if ((ask.system?.length ?? 0) + ask.user.length > most)
      return { reason: 'too_long', message: `prompt longer than ${most} characters` };
    if ((await this.spentBy(ask.tenant)) >= (this.env.AI_DAILY_BUDGET_USD * 1e6) / TENANT_SHARE)
      return {
        reason: 'tenant_budget',
        message: `this school's share of the daily budget is used`,
      };
    const s = await this.spentToday();
    if (s.day >= this.env.AI_DAILY_BUDGET_USD * 1e6)
      return {
        reason: 'budget',
        message: `daily budget of $${this.env.AI_DAILY_BUDGET_USD} reached`,
      };
    if (s.month >= this.env.AI_MONTHLY_BUDGET_USD * 1e6)
      return {
        reason: 'budget',
        message: `monthly budget of $${this.env.AI_MONTHLY_BUDGET_USD} reached`,
      };
    return undefined;
  }

  /** The per-minute limits. Last, so only calls that would really be made count against the minute. */
  private refusalLimits(ask: AiAsk): AiRefusal | undefined {
    if (!this.tenantMinute.take(ask.tenant))
      return { reason: 'rate', message: `this school's share of the minute is used` };
    if (!this.perMinute.take('all'))
      return {
        reason: 'rate',
        message: `more than ${this.env.AI_MAX_REQUESTS_PER_MINUTE} calls in a minute`,
      };
    return undefined;
  }

  /**
   * A tenant's estimated spend today (UTC): reloaded from ai_usage_tenant at most once a minute
   * (so it survives a restart and sees other nodes) and added to in memory in between. A tenant
   * that is not an institute id (tests) is tracked in memory only.
   */
  private async spentBy(tenant: string): Promise<number> {
    const utcDay = new Date().toISOString().slice(0, 10);
    if (this.tenantSpent.utcDay !== utcDay) this.tenantSpent = { utcDay, byTenant: new Map() };
    const e = this.tenantSpent.byTenant.get(tenant);
    if (e && (!UUID_RE.test(tenant) || Date.now() - e.at <= MINUTE)) return e.cost;
    let cost = e?.cost ?? 0;
    if (UUID_RE.test(tenant)) {
      try {
        const { rows } = await this.db.withTenant(
          { tenantId: tenant, campus: ALL_CAMPUSES },
          (tx) =>
            tx.execute<{ c: number }>(sql`
            select coalesce(sum(cost_micro_usd), 0)::float8 as c from ai_usage_tenant where day = ${utcDay}::date`),
        );
        cost = Math.max(cost, rows[0]?.c ?? 0);
      } catch (err) {
        this.log.warn(`could not read the tenant's spend: ${(err as Error).message}`);
      }
    }
    this.tenantSpent.byTenant.set(tenant, { cost, at: Date.now() });
    return cost;
  }

  /**
   * Estimated spend for today and this month (UTC). ponytail: read from the table at most once a
   * minute and added to in memory between reads, correct for the single API node; with a second
   * node the two could overshoot a limit by up to a minute of calls.
   */
  private async spentToday() {
    const utcDay = new Date().toISOString().slice(0, 10);
    if (!this.spent || this.spent.utcDay !== utcDay || Date.now() - this.spent.at > MINUTE) {
      const { rows } = await this.db.global((tx) =>
        tx.execute<{ day: number; month: number }>(sql`
          select coalesce(sum(cost_micro_usd) filter (where day = ${utcDay}::date), 0)::float8 as day,
                 coalesce(sum(cost_micro_usd), 0)::float8 as month
          from ai_usage where day >= date_trunc('month', ${utcDay}::date)`),
      );
      this.spent = { day: rows[0]?.day ?? 0, month: rows[0]?.month ?? 0, utcDay, at: Date.now() };
    }
    return this.spent;
  }

  /**
   * Takes one place of the institute's monthly quota (UTC month, `teacher.*` features), or says it is
   * full. One advisory lock per institute makes the count and the increment one step.
   */
  private async reserve(tenant: string, feature: string, monthly: number): Promise<boolean> {
    const utcDay = new Date().toISOString().slice(0, 10);
    try {
      return await this.db.withTenant({ tenantId: tenant, campus: ALL_CAMPUSES }, async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tenant}, 9))`);
        const { rows } = await tx.execute<{ n: number }>(sql`
          select coalesce(sum(requests), 0)::int as n from ai_usage_tenant
          where day >= date_trunc('month', ${utcDay}::date) and feature like 'teacher.%'`);
        if ((rows[0]?.n ?? 0) >= monthly) return false;
        await this.upsertTenant(tx, tenant, utcDay, feature, { requests: 1 });
        return true;
      });
    } catch (e) {
      // Failing closed: if the quota cannot be checked, the call is not made.
      this.log.warn(`could not reserve quota: ${(e as Error).message}`);
      return false;
    }
  }

  private upsertTenant(
    tx: Parameters<Parameters<Db['withTenant']>[1]>[0],
    tenant: string,
    utcDay: string,
    feature: string,
    d: Delta,
  ) {
    const v = (k: keyof Delta) => d[k] ?? 0;
    return tx.execute(sql`
      insert into ai_usage_tenant (institution_id, day, feature, requests, cache_hits, errors, blocked,
                                   input_tokens, output_tokens, cost_micro_usd)
      values (${tenant}::uuid, ${utcDay}::date, ${feature}, ${Math.max(0, v('requests'))}, ${v('cache_hits')},
              ${v('errors')}, ${v('blocked')}, ${v('input_tokens')}, ${v('output_tokens')}, ${v('cost_micro_usd')})
      on conflict (institution_id, day, feature) do update set
        requests = greatest(0, ai_usage_tenant.requests + ${v('requests')}),
        cache_hits = ai_usage_tenant.cache_hits + excluded.cache_hits,
        errors = ai_usage_tenant.errors + excluded.errors,
        blocked = ai_usage_tenant.blocked + excluded.blocked,
        input_tokens = ai_usage_tenant.input_tokens + excluded.input_tokens,
        output_tokens = ai_usage_tenant.output_tokens + excluded.output_tokens,
        cost_micro_usd = ai_usage_tenant.cost_micro_usd + excluded.cost_micro_usd`);
  }

  /** Adds to today's per-institute counters. A failure to count is logged and never fails the caller. */
  private async bump(tenant: string, feature: string, d: Delta) {
    if (!UUID_RE.test(tenant)) return;
    const utcDay = new Date().toISOString().slice(0, 10);
    try {
      await this.db.withTenant({ tenantId: tenant, campus: ALL_CAMPUSES }, (tx) =>
        this.upsertTenant(tx, tenant, utcDay, feature, d),
      );
    } catch (e) {
      this.log.warn(`could not record tenant usage: ${(e as Error).message}`);
    }
  }

  /**
   * Adds to today's counters, platform-wide and (for an institute) per institute. `reserved`: the
   * request was already counted for the institute when its quota place was taken.
   */
  private async record(
    ask: AiAsk,
    model: string,
    count: Count,
    inTok = 0,
    outTok = 0,
    cost = 0,
    reserved = false,
  ) {
    const utcDay = new Date().toISOString().slice(0, 10);
    const col = sql.raw(count); // one of four names fixed in this file, never input
    try {
      await this.db.global((tx) =>
        tx.execute(sql`
          insert into ai_usage (day, feature, model, ${col}, input_tokens, output_tokens, cost_micro_usd)
          values (${utcDay}::date, ${ask.feature}, ${model}, 1, ${inTok}, ${outTok}, ${cost})
          on conflict (day, feature, model) do update set
            ${col} = ai_usage.${col} + 1,
            input_tokens = ai_usage.input_tokens + excluded.input_tokens,
            output_tokens = ai_usage.output_tokens + excluded.output_tokens,
            cost_micro_usd = ai_usage.cost_micro_usd + excluded.cost_micro_usd`),
      );
    } catch (e) {
      this.log.warn(`could not record usage: ${(e as Error).message}`);
    }
    await this.bump(ask.tenant, ask.feature, {
      [count]: count === 'requests' && reserved ? 0 : 1,
      input_tokens: inTok,
      output_tokens: outTok,
      cost_micro_usd: cost,
    });
  }
}
