import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalService } from '../src/modules/portal/application/portal.service.js';
import { AiService } from '../src/platform/ai/ai.service.js';
import { AiError, converse, costMicroUsd, priceOf } from '../src/platform/ai/bedrock.js';
import { loadEnv } from '../src/platform/config/env.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { TEST_ENCRYPTION_KEY, testEnv } from './fixtures.js';
import { harness } from './harness.js';

// The central AI provider (platform/ai, Amazon Bedrock). Bedrock itself is always a stand-in here:
// no test calls AWS or spends anything. `pnpm ai:check` is the real call, run by hand with a key.
const KEY = 'bedrock-api-key-FAKE-0123456789abcdef';
const ON = { AI_PROVIDER: 'bedrock', AWS_BEARER_TOKEN_BEDROCK: KEY };
const cfg = { region: 'ap-southeast-2', apiKey: KEY, timeoutMs: 2000, retries: 2 };
const ask = { model: 'amazon.nova-lite-v1:0', system: 'Be brief.', user: 'Say OK', maxTokens: 5 };

interface Call {
  url: string;
  headers: Record<string, string>;
  body: { messages: { content: { text: string }[] }[]; system?: unknown; inferenceConfig: unknown };
}
const promptOf = (c?: Call) => c?.body.messages[0]?.content[0]?.text ?? '';
let calls: Call[] = [];
/** What "Bedrock" answers next: a status + body, or a function of the prompt it was sent. */
let answer: (prompt: string) => { status: number; body: unknown };
const says = (text: string, inputTokens = 400, outputTokens = 2) => ({
  status: 200,
  body: {
    output: { message: { role: 'assistant', content: [{ text }] } },
    usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
    stopReason: 'end_turn',
  },
});
const fails = (status: number, message: string) => ({ status, body: { message } });

beforeEach(() => {
  calls = [];
  answer = () => says('OK');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    // Rahbar's agent (agent.ts) asks first; an answer that is not its JSON hands the question to
    // the engine, whose routing these tests are about (the agent has test/rahbar-agent.test.ts).
    if (/^(The person asked before|Question: )/.test(body.messages[0].content[0].text))
      return new Response(JSON.stringify(says('-').body));
    calls.push({ url, headers: init.headers as Record<string, string>, body });
    const a = answer(body.messages[0].content[0].text);
    return new Response(JSON.stringify(a.body), { status: a.status });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Bedrock client', () => {
  it('sends the key as a bearer token to the regional Converse endpoint and reads the usage', async () => {
    const r = await converse(cfg, ask);
    expect(r).toMatchObject({ text: 'OK', model: ask.model, inputTokens: 400, outputTokens: 2 });
    expect(calls[0]?.url).toBe(
      'https://bedrock-runtime.ap-southeast-2.amazonaws.com/model/amazon.nova-lite-v1%3A0/converse',
    );
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]?.body).toEqual({
      messages: [{ role: 'user', content: [{ text: 'Say OK' }] }],
      system: [{ text: 'Be brief.' }],
      inferenceConfig: { maxTokens: 5, temperature: 0 },
    });
  });

  it('any Bedrock model is only a different id: Claude, Nova, Llama share the request', async () => {
    for (const model of ['au.anthropic.claude-haiku-4-5-20251001-v1:0', 'amazon.nova-micro-v1:0'])
      await converse(cfg, { ...ask, model });
    expect(calls.map((c) => decodeURIComponent(c.url.split('/model/')[1] as string))).toEqual([
      'au.anthropic.claude-haiku-4-5-20251001-v1:0/converse',
      'amazon.nova-micro-v1:0/converse',
    ]);
    expect(calls[0]?.body).toEqual(calls[1]?.body);
  });

  it('a refused key is an error a person can act on, and the key is not in it', async () => {
    answer = () => fails(403, 'Invalid API Key format: Must start with pre-defined prefix');
    const e = await converse(cfg, ask).catch((x) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(e.code).toBe('auth');
    expect(e.message).toMatch(/API key was refused.*AWS_BEARER_TOKEN_BEDROCK/);
    expect(e.message).not.toContain(KEY);
    expect(calls.length, 'a refused key is not retried').toBe(1);
  });

  it('an unknown model id says to check AI_MODEL', async () => {
    answer = () => fails(400, 'The provided model identifier is invalid.');
    const e = await converse(cfg, { ...ask, model: 'nope' }).catch((x) => x);
    expect(e.code).toBe('model');
    expect(e.message).toMatch(/Check AI_MODEL/);
  });

  it('throttling is retried with a pause, then given up as "throttled"', async () => {
    let n = 0;
    answer = () => (++n < 3 ? fails(429, 'Too many requests') : says('OK'));
    expect((await converse(cfg, ask)).text).toBe('OK');
    expect(calls.length).toBe(3);
    answer = () => fails(429, 'Too many requests');
    expect((await converse({ ...cfg, retries: 1 }, ask).catch((x) => x)).code).toBe('throttled');
  });

  it('gives up at the timeout and does not try again', async () => {
    let n = 0;
    vi.stubGlobal('fetch', (_u: string, init: RequestInit) => {
      n++;
      return new Promise((_ok, no) =>
        init.signal?.addEventListener('abort', () => no(init.signal?.reason)),
      );
    });
    const e = await converse({ ...cfg, timeoutMs: 30 }, ask).catch((x) => x);
    expect(e.code).toBe('timeout');
    expect(n).toBe(1);
  });

  it('estimates cost from list prices, with regional prefixes and an override', () => {
    expect(priceOf('amazon.nova-micro-v1:0')).toEqual([0.035, 0.14]);
    expect(priceOf('apac.amazon.nova-lite-v1:0')).toEqual([0.06, 0.24]);
    // Unknown models are priced high so limits trip early, unless the price is given.
    expect(priceOf('some.new-model-v9')).toEqual([1, 5]);
    expect(priceOf('some.new-model-v9', [0.2, 0.4])).toEqual([0.2, 0.4]);
    // 1M input + 1M output tokens of Nova Lite = $0.30 = 300,000 micro-USD.
    expect(costMicroUsd(1e6, 1e6, [0.06, 0.24])).toBe(300_000);
  });
});

describe('configuration', () => {
  const base = { DATABASE_URL: 'postgres://x', APP_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY };
  it('AI is off unless asked for, and on needs a key', () => {
    expect(loadEnv(base).AI_PROVIDER).toBe('off');
    expect(() => loadEnv({ ...base, AI_PROVIDER: 'bedrock' })).toThrow(/AWS_BEARER_TOKEN_BEDROCK/);
    const env = loadEnv({ ...base, ...ON, AI_MODEL: 'amazon.nova-micro-v1:0' });
    expect(env.AI_MODEL).toBe('amazon.nova-micro-v1:0');
    expect(env.AWS_BEDROCK_REGION).toBe('ap-southeast-2');
    expect(loadEnv({ ...base, AI_PRICE_USD_PER_MTOK: '0.2,0.4' }).AI_PRICE_USD_PER_MTOK).toEqual([
      0.2, 0.4,
    ]);
  });
});

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let portal: PortalService;
const staff = { id: 'x', email: 'ops@edura.test', name: 'Ops' };
const usage = async (feature: string) =>
  (await portal.aiUsage(staff)).filter((r) => r.feature === feature);
/** Replies with the number of the option whose title is exactly `title` (0 if it is not listed). */
const choosing = (title: string) => (prompt: string) =>
  says(
    /^(\d+)\. /.exec(prompt.split('\n').find((l) => l.endsWith(`. ${title}`)) ?? '0. ')?.[1] ?? '0',
  );

beforeAll(async () => {
  h = await harness(ON);
  portal = new PortalService(h.db, new SecretBox(TEST_ENCRYPTION_KEY), { send: async () => {} });
}, 120_000);
afterAll(async () => {
  await h.close();
});

describe('central AI service', () => {
  const service = (env: Record<string, string> = {}) =>
    new AiService(testEnv({ ...ON, ...env }), h.db);

  it('switched off: answers null and never calls out', async () => {
    const off = new AiService(testEnv(), h.db);
    expect(off.enabled).toBe(false);
    expect(await off.complete({ tenant: 'school-a', feature: 't-off', user: 'hello' })).toBeNull();
    expect(calls.length).toBe(0);
  });

  it('records requests, tokens and estimated cost per feature and model', async () => {
    const ai = service({ AI_MODEL: 'amazon.nova-micro-v1:0' });
    answer = () => says('fine', 1000, 100);
    expect(await ai.complete({ tenant: 'school-a', feature: 't-count', user: 'one' })).toBe('fine');
    expect(await ai.complete({ tenant: 'school-a', feature: 't-count', user: 'two' })).toBe('fine');
    expect(await usage('t-count')).toMatchObject([
      {
        model: 'amazon.nova-micro-v1:0',
        requests: 2,
        inputTokens: 2000,
        outputTokens: 200,
        // 2 x (1000 x $0.035 + 100 x $0.14) per million = $0.000098
        costUsd: 0.000098,
      },
    ]);
  });

  it('the model is configuration: a different AI_MODEL is called and counted as itself', async () => {
    await service({ AI_MODEL: 'au.anthropic.claude-haiku-4-5-20251001-v1:0' }).complete({
      tenant: 'school-a',
      feature: 't-model',
      user: 'hello',
    });
    expect(calls[0]?.url).toContain('au.anthropic.claude-haiku-4-5');
    expect((await usage('t-model'))[0]?.model).toBe('au.anthropic.claude-haiku-4-5-20251001-v1:0');
  });

  it('answers a repeated question from the cache, and two at once with one call', async () => {
    const ai = service();
    const q = { tenant: 'school-a', feature: 't-cache', user: 'same question' };
    expect(await Promise.all([ai.complete(q), ai.complete(q)])).toEqual(['OK', 'OK']);
    expect(calls.length).toBe(1);
    await ai.complete(q);
    expect(calls.length).toBe(1);
    expect(await usage('t-cache')).toMatchObject([{ requests: 1, cacheHits: 1 }]);
  });

  it('never asks for more output than the ceiling', async () => {
    await service({ AI_MAX_OUTPUT_TOKENS: '50' }).complete({
      tenant: 'school-a',
      feature: 't-max',
      user: 'x',
      maxTokens: 4000,
    });
    expect(calls[0]?.body.inferenceConfig).toMatchObject({ maxTokens: 50 });
  });

  it('stops at the daily and monthly budget', async () => {
    // What the earlier tests "spent" is already over a budget of a millionth of a dollar.
    const tiny: Record<string, string>[] = [
      { AI_DAILY_BUDGET_USD: '0.000001' },
      { AI_MONTHLY_BUDGET_USD: '0.000001' },
    ];
    for (const env of tiny)
      expect(
        await service(env).complete({ tenant: 'school-a', feature: 't-budget', user: 'hello' }),
      ).toBeNull();
    expect(calls.length).toBe(0);
    expect(await usage('t-budget')).toMatchObject([{ requests: 0, blocked: 2, costUsd: 0 }]);
  });

  it('stops a flood: no more calls than the per-minute ceiling', async () => {
    const ai = service({ AI_MAX_REQUESTS_PER_MINUTE: '3' });
    const got = [];
    // Each from a different school, so no one school's share is what stops them.
    for (let i = 0; i < 6; i++)
      got.push(await ai.complete({ tenant: `school-${i}`, feature: 't-flood', user: `q${i}` }));
    expect(got.filter((x) => x !== null).length).toBe(3);
    expect(calls.length).toBe(3);
  });

  it('one school gets only its share of the minute: another school is still answered', async () => {
    const ai = service({ AI_MAX_REQUESTS_PER_MINUTE: '8' }); // a quarter each: 2 a minute
    const got = [];
    for (let i = 0; i < 5; i++)
      got.push(await ai.complete({ tenant: 'school-a', feature: 't-share', user: `a${i}` }));
    expect(got.filter((x) => x !== null).length).toBe(2);
    expect(await ai.complete({ tenant: 'school-b', feature: 't-share', user: 'b0' })).toBe('OK');
  });

  it('one school gets only its share of the daily budget', async () => {
    const ai = service(); // $1 a day: a quarter is $0.25 a school
    answer = () => says('OK', 2_000_000, 0); // $0.12 a call at Nova Lite prices
    const got = [];
    for (let i = 0; i < 4; i++)
      got.push(await ai.complete({ tenant: 'school-a', feature: 't-day', user: `a${i}` }));
    expect(got.filter((x) => x !== null).length).toBe(3); // $0, $0.12, $0.24 spent before each
    expect(await ai.complete({ tenant: 'school-b', feature: 't-day', user: 'b0' })).toBe('OK');
  });

  it('refuses a prompt far too long to be a question', async () => {
    expect(
      await service().complete({ tenant: 'school-a', feature: 't-long', user: 'x'.repeat(30_000) }),
    ).toBeNull();
    expect(calls.length).toBe(0);
  });

  it('after a refused key it answers null and stops calling for a while', async () => {
    const ai = service();
    answer = () => fails(403, 'The security token included in the request is invalid.');
    expect(await ai.complete({ tenant: 'school-a', feature: 't-key', user: 'a' })).toBeNull();
    expect(await ai.complete({ tenant: 'school-a', feature: 't-key', user: 'b' })).toBeNull();
    expect(calls.length).toBe(1);
    expect(await usage('t-key')).toMatchObject([{ requests: 0, errors: 1, blocked: 1 }]);
  });
});

describe('Rahbar through the central AI service', () => {
  const rahbar = async (cookie: string, text: string) => {
    const r = await h.call('POST', '/assistant/ask', cookie, { text });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.body).not.toContain(KEY);
    return r.json() as { kind: string; intent?: string; title: string; link?: { href: string } };
  };

  it('a question the engine gets wrong is answered with what the model chooses', async () => {
    // Without the model this is "list my courses" (see the accuracy cases).
    answer = choosing('How to: Add a teacher');
    const a = await rahbar(h.adminA, 'hire a teacher');
    expect(a.kind).toBe('guide');
    expect(a.link?.href).toBe('/staff/new');
    // The model was sent the question and option titles only, and asked for a few tokens.
    expect(calls.length).toBe(1);
    expect(calls[0]?.body.inferenceConfig).toMatchObject({ maxTokens: 8 });
    expect(promptOf(calls[0])).toMatch(
      /^Asked by the school administrator: hire a teacher\n\n1\. /,
    );
    expect(await usage('rahbar')).toMatchObject([{ requests: 1, inputTokens: 400 }]);
  });

  it('a question the engine is sure of is never sent for routing', async () => {
    expect((await rahbar(h.adminA, 'how do I add a student')).link?.href).toBe('/students/new');
    expect((await rahbar(h.adminA, 'hi')).intent).toBe('greeting');
    expect(calls.length).toBe(0);
  });

  it('the model only chooses among what the role may see', async () => {
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    // Whatever the model says, a student's list holds no staff answer to choose.
    answer = () => says('999');
    const a = await rahbar(cookie, 'list every student who has not paid');
    expect(calls.length).toBe(1);
    expect(promptOf(calls[0])).toMatch(/^Asked by a student: /);
    expect(promptOf(calls[0])).not.toMatch(
      /Who has unpaid fees|How many students do we have|Add a teacher/,
    );
    expect(a.intent).not.toBe('fees_due');
  });

  it('"none of these" from the model is an honest "not sure"', async () => {
    answer = () => says('0');
    expect((await rahbar(h.adminA, 'what is the capital of france please')).kind).toBe('unsure');
  });

  it('when Bedrock fails Rahbar still answers by itself, and nothing leaks', async () => {
    answer = () => fails(403, 'API key expired');
    const a = await rahbar(h.adminA, 'give a new teacher an account');
    expect(['answer', 'guide', 'unsure', 'denied']).toContain(a.kind);
    expect(JSON.stringify(a)).not.toMatch(/Bedrock|API key|403/);
  });
});
