import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { TtlCache } from '../cache/ttl-cache.js';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { Db } from '../db/db.js';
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
  /** Never above AI_MAX_OUTPUT_TOKENS. Ask for as little as the answer needs. */
  maxTokens?: number;
}

const MINUTE = 60_000;
/** One tenant may use at most 1/TENANT_SHARE of the per-minute calls and of the daily budget. */
const TENANT_SHARE = 4;
/** The same question to the same model gets the same answer for this long, at no cost. */
const CACHE_MS = 6 * 60 * MINUTE;
/** About 6,000 tokens. A prompt this long is a bug in the caller, not a question. */
const MAX_PROMPT_CHARS = 24_000;
/** After a failure, how long nothing is sent: a wrong key or model must not slow every request. */
const PAUSE_MS: Record<AiErrorCode, number> = {
  auth: 5 * MINUTE,
  model: 5 * MINUTE,
  timeout: MINUTE,
  throttled: MINUTE / 2,
  unavailable: MINUTE / 2,
};

type Count = 'requests' | 'cache_hits' | 'errors' | 'blocked';

/**
 * The one door to a language model for every module. It owns the provider, the model, the limits
 * and the usage record, so a module only says what it wants answered.
 *
 * `complete` returns null whenever there is no answer to give: AI switched off, a limit reached, or
 * the provider failed. Callers must always have a path without AI; the reason is logged here.
 */
@Injectable()
export class AiService {
  private readonly log = new Logger('ai');
  private readonly cache = new TtlCache<string>(CACHE_MS, 5_000);
  private readonly inflight = new Map<string, Promise<string | null>>();
  private readonly perMinute: RateLimiter;
  private readonly tenantMinute: RateLimiter;
  /** Each tenant's estimated spend today (UTC), in micro-USD. */
  private tenantSpent = { utcDay: '', byTenant: new Map<string, number>() };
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

  complete(ask: AiAsk): Promise<string | null> {
    if (!this.enabled) return Promise.resolve(null);
    // With the chain, "the model" is whichever answers: rows that no model answered are kept under "gemini".
    const model = this.chain ? 'gemini' : this.env.AI_MODEL;
    const maxTokens = Math.min(
      ask.maxTokens ?? this.env.AI_MAX_OUTPUT_TOKENS,
      this.env.AI_MAX_OUTPUT_TOKENS,
    );
    const key = createHash('sha256')
      .update(JSON.stringify([model, ask.system ?? '', ask.user, maxTokens]))
      .digest('base64');
    // The same question arriving twice at once is one call.
    const running = this.inflight.get(key);
    if (running) return running;
    const p = this.run(ask, model, maxTokens, key).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async run(
    ask: AiAsk,
    model: string,
    maxTokens: number,
    key: string,
  ): Promise<string | null> {
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      await this.record(ask.feature, model, 'cache_hits');
      return cached;
    }
    const refused = await this.refusal(ask);
    if (refused) {
      if (Date.now() - this.lastLimitLog > 10 * MINUTE) {
        this.lastLimitLog = Date.now();
        this.log.warn(`not calling the model (${ask.feature}): ${refused}`);
      }
      await this.record(ask.feature, model, 'blocked');
      return null;
    }
    try {
      const r = this.chain
        ? await this.chain.complete(
            { system: ask.system, user: ask.user, maxTokens },
            this.env.AI_TIMEOUT_MS,
          )
        : await converse(
            {
              region: this.env.AWS_BEDROCK_REGION,
              apiKey: this.env.AWS_BEARER_TOKEN_BEDROCK as string,
              timeoutMs: this.env.AI_TIMEOUT_MS,
            },
            { model, system: ask.system, user: ask.user, maxTokens },
          );
      const cost = costMicroUsd(r.inputTokens, r.outputTokens, this.priceFor(r.model));
      if (this.spent) {
        this.spent.day += cost;
        this.spent.month += cost;
      }
      this.tenantSpent.byTenant.set(ask.tenant, this.spentBy(ask.tenant) + cost);
      await this.record(ask.feature, r.model, 'requests', r.inputTokens, r.outputTokens, cost);
      this.cache.set(key, r.text);
      return r.text;
    } catch (e) {
      const code: AiErrorCode = e instanceof AiError ? e.code : 'unavailable';
      this.pausedUntil = Date.now() + PAUSE_MS[code];
      this.log.warn(
        `${ask.feature}: ${code}: ${(e as Error).message} (paused ${PAUSE_MS[code] / 1000} s)`,
      );
      await this.record(ask.feature, model, 'errors');
      return null;
    }
  }

  /** Why this call must not be made, if there is a reason. */
  private async refusal(ask: AiAsk): Promise<string | undefined> {
    if (Date.now() < this.pausedUntil) return 'paused after a provider error';
    if ((ask.system?.length ?? 0) + ask.user.length > MAX_PROMPT_CHARS)
      return `prompt longer than ${MAX_PROMPT_CHARS} characters`;
    if (this.spentBy(ask.tenant) >= (this.env.AI_DAILY_BUDGET_USD * 1e6) / TENANT_SHARE)
      return `this school's share of the daily budget is used`;
    const s = await this.spentToday();
    if (s.day >= this.env.AI_DAILY_BUDGET_USD * 1e6)
      return `daily budget of $${this.env.AI_DAILY_BUDGET_USD} reached`;
    if (s.month >= this.env.AI_MONTHLY_BUDGET_USD * 1e6)
      return `monthly budget of $${this.env.AI_MONTHLY_BUDGET_USD} reached`;
    // Last, so only calls that would really be made count against the minute.
    if (!this.tenantMinute.take(ask.tenant)) return `this school's share of the minute is used`;
    if (!this.perMinute.take('all'))
      return `more than ${this.env.AI_MAX_REQUESTS_PER_MINUTE} calls in a minute`;
    return undefined;
  }

  /**
   * A tenant's estimated spend today (UTC). ponytail: kept in memory, so a restart forgets it (the
   * all-tenant budgets above still hold); add a tenant column to ai_usage if that matters.
   */
  private spentBy(tenant: string): number {
    const utcDay = new Date().toISOString().slice(0, 10);
    if (this.tenantSpent.utcDay !== utcDay) this.tenantSpent = { utcDay, byTenant: new Map() };
    return this.tenantSpent.byTenant.get(tenant) ?? 0;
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

  /** Adds to today's counters. A failure to count is logged and never fails the caller. */
  private async record(
    feature: string,
    model: string,
    count: Count,
    inTok = 0,
    outTok = 0,
    cost = 0,
  ) {
    const utcDay = new Date().toISOString().slice(0, 10);
    const col = sql.raw(count); // one of four names fixed in this file, never input
    try {
      await this.db.global((tx) =>
        tx.execute(sql`
          insert into ai_usage (day, feature, model, ${col}, input_tokens, output_tokens, cost_micro_usd)
          values (${utcDay}::date, ${feature}, ${model}, 1, ${inTok}, ${outTok}, ${cost})
          on conflict (day, feature, model) do update set
            ${col} = ai_usage.${col} + 1,
            input_tokens = ai_usage.input_tokens + excluded.input_tokens,
            output_tokens = ai_usage.output_tokens + excluded.output_tokens,
            cost_micro_usd = ai_usage.cost_micro_usd + excluded.cost_micro_usd`),
      );
    } catch (e) {
      this.log.warn(`could not record usage: ${(e as Error).message}`);
    }
  }
}
