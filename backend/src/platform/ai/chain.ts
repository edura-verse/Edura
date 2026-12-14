// A chain of models behind one call. When a model has no requests left (it answers "too many
// requests", or Edura's own count says it is at its limit) the same request goes to the next model
// straight away: no waiting, no back-off, the person asking sees one slightly slower answer at most.
//
// A model that is full rests until it should have room again and is not asked in the meantime, so a
// full model costs nothing after the first "no". The chain knows nothing about Google: it is given a
// function that asks one model one question, which is also how the tests drive it.
//
// State lives in memory, correct for the single API node. ponytail: with a second node each node
// learns a model is full on its own (one wasted request per model per rest); share it through the
// database only if that ever matters.
import { AiError, type AiResult } from './bedrock.js';

export interface ChainRequest {
  system?: string;
  user: string;
  maxTokens: number;
  temperature?: number;
}

/** One model of the chain. `rpm`/`rpd`: requests a minute / a day the provider allows it. */
export interface ChainModel {
  id: string;
  rpm?: number;
  rpd?: number;
}

/** Asks one model one question. Throws AiError; ModelBusy and NoAnswer say more. */
export type ChainCall = (model: string, req: ChainRequest, timeoutMs: number) => Promise<AiResult>;

/** The model says it has no requests left; `daily` = until the provider's day rolls over. */
export class ModelBusy extends AiError {
  constructor(
    message: string,
    readonly retryAfterMs: number,
    readonly daily: boolean,
  ) {
    super('throttled', message);
  }
}

/** The model answered but gave nothing usable for this question (blocked, empty). Not its fault. */
export class NoAnswer extends AiError {
  constructor(message: string) {
    super('unavailable', message);
  }
}

/**
 * Google's free tier for the Gemini API as shown in AI Studio (Rate limits, 2026-12-14), in the
 * order they are tried. Tried live the same day with one tiny question each: the two Flash-Lite
 * models answer in about 2 s and have 500 a day; Gemma 26B answers in under a second but often says
 * "high demand" (503), which is what the chain is for, and has 14,400 a day; Gemini 3 Flash is quick
 * but has 20 a day. Gemma 31B, 3.8 Flash and 3.6 Flash took 25 s or more or said "high demand", so
 * they come last, where they only matter when everything before them is full. Gemini 4 Hydrogen
 * did not answer in 45 s and 2.5 Flash-Lite is closed to new users: neither is listed. Gemma's 16K
 * tokens a minute is the limit that really binds it (about ten Rahbar questions a minute); it is
 * not counted here, the provider's "too many requests" covers it.
 */
export const FREE_TIER: ChainModel[] = [
  { id: 'gemini-3.5-flash-lite', rpm: 15, rpd: 500 },
  { id: 'gemini-3.1-flash-lite', rpm: 15, rpd: 500 },
  { id: 'gemma-4-26b-a4b-it', rpm: 30, rpd: 14_400 },
  { id: 'gemini-3-flash-preview', rpm: 5, rpd: 20 },
  { id: 'gemma-4-31b-it', rpm: 30, rpd: 14_400 },
  { id: 'gemini-3.8-flash', rpm: 5, rpd: 20 },
  { id: 'gemini-3.6-flash', rpm: 5, rpd: 20 },
];

/** "id, id@perMinute/perDay": the limits of a model in FREE_TIER need not be repeated. */
export function parseModels(list: string): ChainModel[] {
  const out = new Map<string, ChainModel>();
  for (const raw of list.split(',')) {
    const entry = raw.trim();
    if (!entry) continue;
    const m = /^([A-Za-z0-9._-]+)(?:@(\d+)\/(\d+))?$/.exec(entry);
    if (!m)
      throw new Error(
        `AI_MODELS: "${entry}" is not a model id or "model-id@perMinute/perDay" (the limits are whole numbers)`,
      );
    const id = m[1] as string;
    if (out.has(id)) continue;
    const known = FREE_TIER.find((k) => k.id === id);
    out.set(
      id,
      m[2] ? { id, rpm: Number(m[2]), rpd: Number(m[3]) } : known ? { ...known } : { id },
    );
  }
  if (!out.size) throw new Error('AI_MODELS needs at least one model id');
  return [...out.values()];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/**
 * An overloaded or slow model rests this long, twice as long each time it fails again without an
 * answer in between, up to MAX_TROUBLE_REST_MS: a model that is always slow costs one wasted try
 * every few minutes, one that had a bad moment is back in half a minute.
 */
const TROUBLE_REST_MS = 30 * 1000;
const MAX_TROUBLE_REST_MS = 10 * MINUTE;
/** A model the provider does not know or refuses: look again in an hour, in case it came back. */
const MODEL_REST_MS = HOUR;
/** Extra rest after the provider's own "try again in N s", so the retry does not land a moment early. */
const MARGIN_MS = 1000;
/** Below this, another model cannot finish inside the request's time: stop and say so. */
const MIN_ATTEMPT_MS = 800;

const PACIFIC = 'America/Los_Angeles'; // Google's daily quotas reset at midnight here
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: PACIFIC });
const clockFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC,
  hourCycle: 'h23',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});
const pacificDay = (t: number) => dayFmt.format(t);
/** Milliseconds until the next Pacific midnight (within an hour of right on the two DST days). */
function untilPacificMidnight(t: number): number {
  const part = (type: string) =>
    Number(clockFmt.formatToParts(t).find((p) => p.type === type)?.value);
  const since = ((part('hour') * 60 + part('minute')) * 60 + part('second')) * 1000 + (t % 1000);
  return 86_400_000 - since;
}

interface Slot {
  model: ChainModel;
  /** When each request of the last minute was sent. */
  recent: number[];
  day: string;
  today: number;
  restUntil: number;
  /** Failures in a row without an answer (trouble only, not "full"). */
  strikes: number;
}

export class ModelChain {
  private readonly slots: Slot[];
  private readonly now: () => number;

  constructor(
    models: ChainModel[],
    private readonly call: ChainCall,
    private readonly opts: { now?: () => number; log?: (message: string) => void } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.slots = models.map((model) => ({
      model,
      recent: [],
      day: '',
      today: 0,
      restUntil: 0,
      strikes: 0,
    }));
  }

  /** Answers from the first model that has room; throws the last model's error if none does. */
  async complete(req: ChainRequest, timeoutMs: number): Promise<AiResult> {
    const deadline = this.now() + timeoutMs;
    let last: AiError | undefined;
    let tried = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i] as Slot;
      const t = this.now();
      if (s.restUntil > t || this.atLimit(s, t)) continue;
      const left = deadline - t;
      if (tried && left < MIN_ATTEMPT_MS) break;
      tried++;
      // A model that hangs must not use up the whole time while another could answer: it gets half,
      // the last one that can answer gets what is left.
      const another = this.slots.slice(i + 1).some((n) => n.restUntil <= t && !this.atLimit(n, t));
      const give = another ? Math.min(left, Math.max(left / 2, MIN_ATTEMPT_MS)) : left;
      // Counted before the call, in the same tick, so requests arriving together cannot all take
      // the last place.
      s.recent.push(t);
      s.today++;
      try {
        const out = await this.call(s.model.id, req, give);
        s.strikes = 0;
        return out;
      } catch (e) {
        const err = e instanceof AiError ? e : new AiError('unavailable', (e as Error).message);
        last = err;
        if (err.code === 'auth') throw err; // one key for every model: the next would fail the same
        this.rest(s, err, t);
      }
    }
    throw last ?? new AiError('throttled', 'every model of the chain is at its limit or resting');
  }

  /** What each model has used and how long it rests, for the check script and tests. */
  status() {
    const t = this.now();
    return this.slots.map((s) => ({
      id: s.model.id,
      usedMinute: s.recent.filter((x) => x > t - MINUTE).length,
      usedToday: s.day === pacificDay(t) ? s.today : 0,
      restingMs: Math.max(0, s.restUntil - t),
    }));
  }

  private atLimit(s: Slot, t: number): boolean {
    s.recent = s.recent.filter((x) => x > t - MINUTE);
    const day = pacificDay(t);
    if (s.day !== day) {
      s.day = day;
      s.today = 0;
    }
    const { rpm, rpd } = s.model;
    return (rpm !== undefined && s.recent.length >= rpm) || (rpd !== undefined && s.today >= rpd);
  }

  private rest(s: Slot, err: AiError, t: number) {
    let ms: number;
    if (err instanceof NoAnswer) return; // this question only
    if (err instanceof ModelBusy)
      // A day's quota comes back at Pacific midnight; look again within the hour even so, in case
      // the provider's day or its limits are not what we think.
      ms = err.daily ? Math.min(untilPacificMidnight(t), HOUR) : err.retryAfterMs + MARGIN_MS;
    else if (err.code === 'model') ms = MODEL_REST_MS;
    else ms = Math.min(TROUBLE_REST_MS * 2 ** s.strikes++, MAX_TROUBLE_REST_MS);
    s.restUntil = t + ms;
    this.opts.log?.(
      `model ${s.model.id} rests for ${Math.round(ms / 1000)} s, the next one answers: ${err.message.slice(0, 200)}`,
    );
  }
}
