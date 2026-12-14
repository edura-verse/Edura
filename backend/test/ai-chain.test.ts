import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiError, type AiResult } from '../src/platform/ai/bedrock.js';
import {
  type ChainModel,
  type ChainRequest,
  FREE_TIER,
  ModelBusy,
  ModelChain,
  NoAnswer,
  parseModels,
} from '../src/platform/ai/chain.js';
import { generate } from '../src/platform/ai/gemini.js';
import { loadEnv } from '../src/platform/config/env.js';
import { TEST_ENCRYPTION_KEY } from './fixtures.js';

// The model chain (platform/ai/chain.ts) and the Gemini client (gemini.ts). No test calls Google:
// the chain is driven by a scripted stand-in for the model call and a clock the test moves by hand,
// the client by a stand-in for fetch. `pnpm ai:check` is the real call, run by hand with a key.

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOON_UTC = Date.UTC(2026, 11, 14, 12, 0, 0); // 04:00 in Pacific time, the day Google counts by
const q: ChainRequest = { user: 'which topic?', maxTokens: 8 };
const ok = (model: string): AiResult => ({
  text: 'OK',
  model,
  inputTokens: 10,
  outputTokens: 1,
  latencyMs: 5,
});

/** A chain over scripted models: `script[id](n)` is what the n-th call to model `id` does. */
function rig(models: ChainModel[], script: Record<string, (n: number) => AiResult | Error> = {}) {
  let t = NOON_UTC;
  const calls: string[] = [];
  const timeouts: number[] = [];
  const logs: string[] = [];
  const chain = new ModelChain(
    models,
    async (model, _req, timeoutMs) => {
      calls.push(model);
      timeouts.push(timeoutMs);
      const out = script[model]?.(calls.filter((c) => c === model).length) ?? ok(model);
      if (out instanceof Error) throw out;
      return out;
    },
    { now: () => t, log: (m) => logs.push(m) },
  );
  return {
    chain,
    calls,
    timeouts,
    logs,
    ask: () => chain.complete(q, 6000),
    advance: (ms: number) => {
      t += ms;
    },
    setNow: (ms: number) => {
      t = ms;
    },
  };
}
const ids = (...names: string[]): ChainModel[] => names.map((id) => ({ id }));
const busy =
  (afterMs = 7000, daily = false) =>
  () =>
    new ModelBusy('model is full', afterMs, daily);

describe('model chain: switching when a model is full', () => {
  it('answers from the first model and says which one answered', async () => {
    const r = rig(ids('a', 'b'));
    const got = await r.ask();
    expect(got.model).toBe('a');
    expect(r.calls).toEqual(['a']);
  });

  it('a model that is full is skipped in the same request, with no waiting, and left alone while it rests', async () => {
    const r = rig(ids('a', 'b'), { a: busy(7000) });
    const started = Date.now();
    expect((await r.ask()).model).toBe('b');
    expect(Date.now() - started, 'switching must not sleep or back off').toBeLessThan(250);
    expect(r.calls).toEqual(['a', 'b']);
    await r.ask(); // a is resting: not even tried
    expect(r.calls).toEqual(['a', 'b', 'b']);
    r.advance(7500); // the provider said 7 s; one more second of margin
    await r.ask();
    expect(r.calls).toEqual(['a', 'b', 'b', 'b']);
    r.advance(1000);
    await r.ask(); // rested: tried again
    expect(r.calls.slice(-2)).toEqual(['a', 'b']);
  });

  it('a model out of requests for the day rests until Pacific midnight, but at most an hour', async () => {
    // 23:30 in Pacific time: midnight is 30 minutes away.
    const late = Date.UTC(2026, 11, 15, 7, 30, 0);
    const r = rig(ids('a', 'b'), { a: busy(0, true) });
    r.setNow(late);
    await r.ask();
    r.advance(29 * MIN);
    await r.ask();
    expect(r.calls).toEqual(['a', 'b', 'b']);
    r.advance(2 * MIN);
    await r.ask();
    expect(r.calls.slice(-2)).toEqual(['a', 'b']);

    // 04:00 Pacific: midnight is 20 hours away, so it is looked at again after an hour.
    const r2 = rig(ids('a', 'b'), { a: busy(0, true) });
    await r2.ask();
    r2.advance(59 * MIN);
    await r2.ask();
    expect(r2.calls).toEqual(['a', 'b', 'b']);
    r2.advance(2 * MIN);
    await r2.ask();
    expect(r2.calls.slice(-2)).toEqual(['a', 'b']);
  });

  it('counts its own requests and skips a model at its per-minute limit without calling it', async () => {
    const r = rig([{ id: 'a', rpm: 2 }, { id: 'b' }]);
    for (let i = 0; i < 3; i++) await r.ask();
    expect(r.calls).toEqual(['a', 'a', 'b']);
    r.advance(61_000); // the minute has passed
    await r.ask();
    expect(r.calls.at(-1)).toBe('a');
  });

  it('counts its own requests against the daily limit, and a new Pacific day starts again', async () => {
    const r = rig([{ id: 'a', rpd: 3 }, { id: 'b' }]);
    for (let i = 0; i < 4; i++) await r.ask();
    expect(r.calls).toEqual(['a', 'a', 'a', 'b']);
    r.advance(24 * HOUR);
    await r.ask();
    expect(r.calls.at(-1)).toBe('a');
  });

  it('twenty requests at once: the limit is reserved before the call, so none is over-sent', async () => {
    const r = rig([{ id: 'a', rpm: 5 }, { id: 'b' }]);
    await Promise.all(Array.from({ length: 20 }, () => r.ask()));
    expect(r.calls.filter((c) => c === 'a').length).toBe(5);
    expect(r.calls.filter((c) => c === 'b').length).toBe(15);
  });

  it('when every model is full it says "throttled" and then makes no call at all until one rests enough', async () => {
    const r = rig(ids('a', 'b'), { a: busy(30_000), b: busy(40_000) });
    const e = await r.ask().catch((x) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(e.code).toBe('throttled');
    expect(r.calls).toEqual(['a', 'b']);
    await r.ask().catch(() => {});
    expect(r.calls, 'nothing is sent while every model is resting').toEqual(['a', 'b']);
    r.advance(31_500 + 1000);
    await r.ask().catch(() => {});
    expect(r.calls.at(-1)).toBe('a');
  });

  it('a refused key stops at once (every model shares the key) and does not rest any model', async () => {
    const r = rig(ids('a', 'b'), { a: () => new AiError('auth', 'key refused') });
    expect((await r.ask().catch((x) => x)).code).toBe('auth');
    expect(r.calls).toEqual(['a']);
    await r.ask().catch(() => {});
    expect(r.calls).toEqual(['a', 'a']);
  });

  it('a model that does not exist or refuses the request rests for an hour, and the next one answers', async () => {
    const r = rig(ids('a', 'b'), { a: () => new AiError('model', 'no such model') });
    expect((await r.ask()).model).toBe('b');
    r.advance(59 * MIN);
    await r.ask();
    expect(r.calls).toEqual(['a', 'b', 'b']);
    r.advance(2 * MIN);
    await r.ask();
    expect(r.calls.slice(-2)).toEqual(['a', 'b']);
  });

  it('an overloaded or slow model rests half a minute, twice as long each time it fails again, and a success starts over', async () => {
    for (const code of ['unavailable', 'timeout'] as const) {
      // Fails twice in a row, answers, fails once more, then answers.
      const r = rig(ids('a', 'b'), {
        a: (n) => (n <= 2 || n === 4 ? new AiError(code, 'trouble') : ok('a')),
      });
      await r.ask(); // a fails: rests 30 s
      r.advance(31_000);
      await r.ask(); // a fails again: rests 60 s
      r.advance(31_000);
      await r.ask(); // still resting
      r.advance(30_000);
      await r.ask(); // answers: the count starts over
      await r.ask(); // fails once more: rests 30 s again, not 120
      r.advance(31_000);
      await r.ask();
      expect(r.calls).toEqual(['a', 'b', 'a', 'b', 'b', 'a', 'a', 'b', 'a']);
    }
  });

  it('however often it fails, a model is looked at again within ten minutes', async () => {
    const r = rig(ids('a', 'b'), { a: () => new AiError('timeout', 'always slow') });
    for (let i = 0; i < 12; i++) {
      await r.ask();
      r.advance(11 * MIN);
    }
    expect(r.calls.filter((c) => c === 'a').length).toBe(12);
  });

  it('a model with no answer for this question (blocked, empty) is skipped for this question only', async () => {
    const r = rig(ids('a', 'b'), { a: (n) => (n === 1 ? new NoAnswer('blocked') : ok('a')) });
    expect((await r.ask()).model).toBe('b');
    expect((await r.ask()).model).toBe('a'); // not resting
  });

  it('a slow model gets half the time while another could still answer, so one request still ends inside the timeout', async () => {
    let t = NOON_UTC;
    const timeouts: number[] = [];
    const chain = new ModelChain(
      ids('a', 'b'),
      async (model, _req, timeoutMs) => {
        timeouts.push(timeoutMs);
        if (model === 'a') {
          t += timeoutMs; // it hangs until it is cut off
          throw new AiError('timeout', 'slow');
        }
        return ok(model);
      },
      { now: () => t },
    );
    expect((await chain.complete(q, 6000)).model).toBe('b');
    expect(timeouts).toEqual([3000, 3000]); // the last model that can answer gets all that is left
  });

  it('too little time left is not spent on a call that cannot finish', async () => {
    let t = NOON_UTC;
    const calls: string[] = [];
    const chain = new ModelChain(
      ids('a', 'b'),
      async (model) => {
        calls.push(model);
        t += 5500;
        throw new AiError('timeout', 'slow');
      },
      { now: () => t },
    );
    expect((await chain.complete(q, 6000).catch((x) => x)).code).toBe('timeout');
    expect(calls).toEqual(['a']);
  });

  it('logs when a model starts resting, once, so a full day does not flood the logs', async () => {
    const r = rig(ids('a', 'b'), { a: busy(7000) });
    await r.ask();
    await r.ask();
    await r.ask();
    expect(r.logs.filter((l) => /a/.test(l) && /rest/i.test(l)).length).toBe(1);
  });

  it('reports each model: what it has used and how long it rests', async () => {
    const r = rig([{ id: 'a', rpm: 10, rpd: 100 }, { id: 'b' }], { a: busy(7000) });
    await r.ask();
    expect(r.chain.status()).toMatchObject([
      { id: 'a', usedMinute: 1, usedToday: 1, restingMs: 8000 },
      { id: 'b', usedMinute: 1, usedToday: 1, restingMs: 0 },
    ]);
  });
});

describe('model list from settings', () => {
  it('the built-in list is the whole free tier, best answers first, with its limits', () => {
    // Fast and plentiful first; the models that took 25 s or more when tried live come last.
    expect(FREE_TIER.map((m) => m.id)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemma-4-26b-a4b-it',
      'gemini-3-flash-preview',
      'gemma-4-31b-it',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
    ]);
    expect(FREE_TIER[0]).toMatchObject({ rpm: 15, rpd: 500 });
    expect(new Set(FREE_TIER.map((m) => m.id)).size).toBe(FREE_TIER.length);
  });

  it('reads "id, id@rpm/rpd": limits come from the table for a known model and can be given for another', () => {
    expect(parseModels('gemma-4-31b-it, my-new-model@5/50 ,gemini-3.5-flash-lite@20/600')).toEqual([
      { id: 'gemma-4-31b-it', rpm: 30, rpd: 14_400 },
      { id: 'my-new-model', rpm: 5, rpd: 50 },
      { id: 'gemini-3.5-flash-lite', rpm: 20, rpd: 600 },
    ]);
    expect(parseModels('some-unknown-model')).toEqual([{ id: 'some-unknown-model' }]);
    expect(parseModels('a,a,b').map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('refuses a list with nothing in it or a bad limit, so a typo does not switch AI off quietly', () => {
    expect(() => parseModels(' , ')).toThrow(/at least one/);
    expect(() => parseModels('a@x/y')).toThrow(/limit/);
  });

  const base = { DATABASE_URL: 'postgres://x', APP_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY };
  it('AI_PROVIDER=gemini needs GEMINI_API_KEY, and AI_MODELS defaults to the free tier', () => {
    expect(() => loadEnv({ ...base, AI_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
    const env = loadEnv({
      ...base,
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'AIza-FAKE-0123456789abcdefghij',
    });
    expect(env.AI_MODELS).toEqual(FREE_TIER);
    const own = loadEnv({
      ...base,
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'AIza-FAKE-0123456789abcdefghij',
      AI_MODELS: 'gemma-4-31b-it',
    });
    expect(own.AI_MODELS.map((m) => m.id)).toEqual(['gemma-4-31b-it']);
  });
});

describe('Gemini client', () => {
  const KEY = 'AIza-FAKE-0123456789abcdefghij';
  interface Seen {
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown> & {
      generationConfig: Record<string, unknown>;
      contents: { role: string; parts: { text: string }[] }[];
    };
  }
  let seen: Seen[] = [];
  let reply: () => { status: number; body: unknown } | Promise<never>;
  const says = (text: string, usage = { promptTokenCount: 400, candidatesTokenCount: 2 }) => ({
    status: 200,
    body: {
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: usage,
    },
  });
  const quota = (quotaId: string, retryDelay?: string) => ({
    status: 429,
    body: {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'You exceeded your current quota',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{ quotaMetric: 'generativelanguage.googleapis.com/x', quotaId }],
          },
          ...(retryDelay
            ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay }]
            : []),
        ],
      },
    },
  });
  const fails = (status: number, message: string, reason?: string) => ({
    status,
    body: { error: { code: status, message, details: reason ? [{ reason }] : [] } },
  });
  const run = (model = 'gemini-3.5-flash-lite', req: Partial<ChainRequest> = {}) =>
    generate(
      KEY,
      model,
      { system: 'Be brief.', user: 'Say OK', maxTokens: 8, temperature: 0, ...req },
      2000,
    );

  beforeEach(() => {
    seen = [];
    reply = () => says('OK');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      seen.push({
        url,
        headers: init.headers as Record<string, string>,
        body: JSON.parse(init.body as string),
      });
      const r = await reply();
      return new Response(JSON.stringify(r.body), { status: r.status });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the key in a header, never in the address, to the model's generateContent endpoint", async () => {
    const r = await run();
    expect(r).toMatchObject({
      text: 'OK',
      model: 'gemini-3.5-flash-lite',
      inputTokens: 400,
      outputTokens: 2,
    });
    expect(seen[0]?.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(seen[0]?.headers['x-goog-api-key']).toBe(KEY);
    expect(seen[0]?.url).not.toContain(KEY);
    expect(seen[0]?.body).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'Say OK' }] }],
      systemInstruction: { parts: [{ text: 'Be brief.' }] },
    });
  });

  it('asks for the answer plus a little room, because a model may think before it answers', async () => {
    await run('gemini-3.5-flash-lite', { maxTokens: 8 });
    expect(seen[0]?.body.generationConfig).toMatchObject({
      maxOutputTokens: 8 + 128,
      temperature: 0,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    });
  });

  it('sends only the settings each model family accepts', async () => {
    await run('gemini-3.6-flash'); // 3.6 and newer ignore sampling settings and will refuse them later
    await run('some-model-without-thinking-levels');
    await run('gemma-4-31b-it');
    // Checked live 2026-12-14: Google answers 400 "MINIMAL is not supported" for these two.
    await run('gemini-3.8-flash');
    await run('gemini-4-hydrogen');
    const config = (i: number) => seen[i]?.body.generationConfig;
    expect(config(0)).not.toHaveProperty('temperature');
    expect(config(0)).toMatchObject({ thinkingConfig: { thinkingLevel: 'MINIMAL' } });
    expect(config(1)).not.toHaveProperty('thinkingConfig');
    expect(config(1)).toMatchObject({ temperature: 0 });
    expect(config(2)).toMatchObject({
      temperature: 0,
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    });
    expect(config(3)).toMatchObject({ thinkingConfig: { thinkingLevel: 'LOW' } });
    expect(config(3)).not.toHaveProperty('temperature');
    expect(config(4)).toMatchObject({ thinkingConfig: { thinkingLevel: 'LOW' } });
  });

  it('leaves out the system part when there is none', async () => {
    await run('gemini-3.5-flash-lite', { system: undefined });
    expect(seen[0]?.body).not.toHaveProperty('systemInstruction');
  });

  it('joins the answer parts, ignores thought parts, and counts thinking as output', async () => {
    reply = () => ({
      status: 200,
      body: {
        candidates: [
          { content: { parts: [{ text: 'hidden', thought: true }, { text: '4' }, { text: '2' }] } },
        ],
        usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 2, thoughtsTokenCount: 30 },
      },
    });
    expect(await run()).toMatchObject({ text: '42', inputTokens: 50, outputTokens: 32 });
  });

  it('429 for the day is "full until tomorrow"; 429 per minute rests as long as Google says', async () => {
    reply = () => quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier');
    let e = await run().catch((x) => x);
    expect(e).toBeInstanceOf(ModelBusy);
    expect(e.daily).toBe(true);
    reply = () => quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '7s');
    e = await run().catch((x) => x);
    expect(e).toMatchObject({ daily: false, retryAfterMs: 7000, code: 'throttled' });
    reply = () => quota('GenerateContentInputTokensPerModelPerMinute-FreeTier', '0.5s');
    expect((await run().catch((x) => x)).retryAfterMs).toBe(500);
    reply = () => quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier');
    expect((await run().catch((x) => x)).retryAfterMs).toBe(30_000);
  });

  it('a wrong key is "auth" even though Google answers 400 for it; the key is never in the message', async () => {
    const wrong = [
      fails(400, 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID'),
      fails(403, 'Your project has been denied access.'),
      fails(401, 'Request had invalid authentication credentials.'),
    ];
    for (const w of wrong) {
      reply = () => w;
      const e = await run().catch((x) => x);
      expect(e).toBeInstanceOf(AiError);
      expect(e.code).toBe('auth');
      expect(e.message).toMatch(/GEMINI_API_KEY/);
      expect(e.message).not.toContain(KEY);
    }
  });

  it('an unknown model or a refused request is a "model" problem; 5xx and a lost connection are "unavailable"', async () => {
    reply = () => fails(404, 'models/nope is not found for API version v1beta');
    expect((await run('nope').catch((x) => x)).code).toBe('model');
    reply = () => fails(400, 'Unable to submit request because thinking_level is not supported');
    expect((await run().catch((x) => x)).code).toBe('model');
    for (const s of [500, 503]) {
      reply = () => fails(s, 'The model is overloaded. Please try again later.');
      expect((await run().catch((x) => x)).code).toBe('unavailable');
    }
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    expect((await run().catch((x) => x)).code).toBe('unavailable');
  });

  it('gives up at the timeout', async () => {
    vi.stubGlobal(
      'fetch',
      (_u: string, init: RequestInit) =>
        new Promise((_ok, no) =>
          init.signal?.addEventListener('abort', () => no(init.signal?.reason)),
        ),
    );
    const e = await generate(KEY, 'gemini-3.5-flash-lite', q, 30).catch((x) => x);
    expect(e.code).toBe('timeout');
  });

  it('a blocked prompt or an empty answer is "no answer" (the next model may do better), with the reason', async () => {
    reply = () => ({ status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } });
    let e = await run().catch((x) => x);
    expect(e).toBeInstanceOf(NoAnswer);
    expect(e.message).toMatch(/SAFETY/);
    reply = () => ({
      status: 200,
      body: { candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] },
    });
    e = await run().catch((x) => x);
    expect(e).toBeInstanceOf(NoAnswer);
    expect(e.message).toMatch(/MAX_TOKENS/);
  });
});
