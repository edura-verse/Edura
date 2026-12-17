import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalService } from '../src/modules/portal/application/portal.service.js';
import { AiService } from '../src/platform/ai/ai.service.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { TEST_ENCRYPTION_KEY, testEnv } from './fixtures.js';
import { harness } from './harness.js';

// The central AI service with the Gemini model chain behind it. Google is always a stand-in here.
const KEY = 'AIza-FAKE-0123456789abcdefghij';
// m-a may send 2 a minute by Edura's own count; m-b has no count and answers what it is asked.
const ON = { AI_PROVIDER: 'gemini', GEMINI_API_KEY: KEY, AI_MODELS: 'm-a@2/100,m-b' };

let calls: {
  model: string;
  prompt: string;
  url: string;
  config: { temperature?: number; maxOutputTokens: number };
}[] = [];
/** What "Google" answers next, by model id and the prompt it was sent. */
let answer: (model: string, prompt: string) => { status: number; body: unknown };
const says = (text: string, prompt = 400, out = 2) => ({
  status: 200,
  body: {
    candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: prompt, candidatesTokenCount: out },
  },
});
const full = () => ({
  status: 429,
  body: {
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      message: 'quota',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }],
        },
      ],
    },
  },
});

beforeEach(() => {
  calls = [];
  answer = () => says('OK');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    const model = decodeURIComponent(url.split('/models/')[1]?.split(':')[0] ?? '');
    const prompt = body.contents[0].parts[0].text as string;
    calls.push({ model, prompt, url, config: body.generationConfig });
    const a = answer(model, prompt);
    return new Response(JSON.stringify(a.body), { status: a.status });
  });
});
afterEach(() => vi.unstubAllGlobals());

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let portal: PortalService;
const staff = { id: 'x', email: 'ops@edura.test', name: 'Ops' };
const usage = async (feature: string) =>
  (await portal.aiUsage(staff)).filter((r) => r.feature === feature);
const service = (env: Record<string, string> = {}) =>
  new AiService(testEnv({ ...ON, ...env }), h.db);
const ask = (feature: string, user: string, tenant = 'school-a') => ({ tenant, feature, user });

beforeAll(async () => {
  h = await harness(ON);
  portal = new PortalService(h.db, new SecretBox(TEST_ENCRYPTION_KEY), { send: async () => {} });
}, 120_000);
afterAll(async () => {
  await h.close();
});

describe('central AI service with the Gemini chain', () => {
  it('is on with the Gemini provider and off without it', () => {
    expect(service().enabled).toBe(true);
    expect(new AiService(testEnv(), h.db).enabled).toBe(false);
  });

  it('when the first model is full the same question is answered by the next, and counted under it', async () => {
    answer = (model) => (model === 'm-a' ? full() : says('from b'));
    const ai = service();
    expect(await ai.complete(ask('g-switch', 'one'))).toBe('from b');
    expect(calls.map((c) => c.model)).toEqual(['m-a', 'm-b']);
    // m-a is now resting: the next question goes straight to m-b.
    expect(await ai.complete(ask('g-switch', 'two'))).toBe('from b');
    expect(calls.map((c) => c.model)).toEqual(['m-a', 'm-b', 'm-b']);
    expect(await usage('g-switch')).toMatchObject([{ model: 'm-b', requests: 2 }]);
  });

  it('stops sending to a model at its own limit and uses the next, with nothing left to wait for', async () => {
    const ai = service();
    for (const q of ['a', 'b', 'c', 'd']) await ai.complete(ask('g-limit', q));
    expect(calls.map((c) => c.model)).toEqual(['m-a', 'm-a', 'm-b', 'm-b']);
    expect(await usage('g-limit')).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({ model: 'm-a', requests: 2 }),
        expect.objectContaining({ model: 'm-b', requests: 2 }),
      ]),
    );
  });

  it('every model full: answers null, one error is counted, and the next question sends nothing', async () => {
    answer = () => full();
    const ai = service();
    expect(await ai.complete(ask('g-all', 'one'))).toBeNull();
    expect(await ai.complete(ask('g-all', 'two'))).toBeNull();
    expect(calls.length, 'one try per model, then nothing').toBe(2);
    expect(await usage('g-all')).toMatchObject(
      expect.arrayContaining([expect.objectContaining({ errors: 1 })]),
    );
  });

  it('a refused key answers null, stops everything for a while, and the key is nowhere in the usage', async () => {
    answer = () => ({
      status: 400,
      body: {
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          details: [{ reason: 'API_KEY_INVALID' }],
        },
      },
    });
    const ai = service();
    expect(await ai.complete(ask('g-key', 'one'))).toBeNull();
    expect(await ai.complete(ask('g-key', 'two'))).toBeNull();
    expect(calls.length).toBe(1);
    expect(JSON.stringify(await usage('g-key'))).not.toContain(KEY);
  });

  it('the same question twice is one call, and the key never travels in the address', async () => {
    const ai = service();
    const q = ask('g-cache', 'same question');
    expect(await Promise.all([ai.complete(q), ai.complete(q)])).toEqual(['OK', 'OK']);
    await ai.complete(q);
    expect(calls.length).toBe(1);
    expect(calls[0]?.url).not.toContain(KEY);
  });

  it('costs nothing on the free tier, and an estimate only when a price is set for a paid key', async () => {
    // Small numbers: the test database is shared, and its daily budget is $1 for every test.
    answer = () => says('x', 1000, 100);
    await service().complete(ask('g-free', 'free'));
    expect(await usage('g-free')).toMatchObject([{ costUsd: 0, inputTokens: 1000 }]);
    await service({ AI_PRICE_USD_PER_MTOK: '0.3,2.5' }).complete(ask('g-paid', 'paid'));
    // 1000 x $0.30 + 100 x $2.50 per million tokens = $0.00055
    expect(await usage('g-paid')).toMatchObject([{ costUsd: 0.00055 }]);
  });
});

describe('the AI teacher through the Gemini chain', () => {
  it('generate() sees which model answered, and its own temperature, output ceiling and timeout apply', async () => {
    answer = (model) => (model === 'm-a' ? full() : says('lesson plan', 500, 300));
    const ai = service();
    const r = await ai.generate({
      ...ask('teacher.lesson', 'plan a lesson on fractions'),
      temperature: 0.7,
      fresh: true,
    });
    expect(r).toMatchObject({ text: 'lesson plan', model: 'm-b', cached: false });
    expect(calls.map((c) => c.model)).toEqual(['m-a', 'm-b']);
    // The long ceiling of generations (plus the room for thinking), not Rahbar's 300; the asked temperature.
    expect(calls[1]?.config.maxOutputTokens).toBe(ai.outputCap('teacher.lesson') + 128);
    expect(calls[1]?.config.temperature).toBe(0.7);
    expect(await usage('teacher.lesson')).toMatchObject([{ model: 'm-b', requests: 1 }]);
  });
});

describe('Rahbar through the Gemini chain', () => {
  it('a question the engine gets wrong is answered with what the model chooses, even when the first model is full', async () => {
    answer = (model, prompt) => {
      if (model === 'm-a') return full();
      const line = prompt.split('\n').find((l) => l.endsWith('. How to: Add a teacher'));
      return says(/^(\d+)\. /.exec(line ?? '0. ')?.[1] ?? '0');
    };
    const r = await h.call('POST', '/assistant/ask', h.adminA, { text: 'hire a teacher' });
    expect(r.statusCode, r.body).toBe(200);
    const a = r.json() as { kind: string; link?: { href: string } };
    expect(a.kind).toBe('guide');
    expect(a.link?.href).toBe('/staff/new');
    // The agent (agent.ts) is asked first; its reply is not the agreed JSON, so the engine's
    // routing question goes to the model that is not full.
    expect(calls.map((c) => c.model)).toEqual(['m-a', 'm-b', 'm-b']);
    expect(calls[1]?.prompt).toMatch(/^Question: hire a teacher$/);
    expect(r.body).not.toContain(KEY);
    // Only the question and the option titles were sent.
    expect(calls[2]?.prompt).toMatch(/^Asked by the school administrator: hire a teacher\n\n1\. /);
  });
});
