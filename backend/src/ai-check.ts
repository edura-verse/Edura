// Real calls to the AI provider (Google Gemini when GEMINI_API_KEY is set, else Amazon Bedrock), run
// by hand (never by the tests or the app at start-up):
//
//   pnpm ai:check                             one tiny call: Bedrock = AI_MODEL; Gemini = every model of
//                                             the chain (AI_MODELS), one by one: which ids work, how fast
//   pnpm ai:check compare <model> <model> ... Rahbar's held-out questions through each model:
//                                             accuracy, speed, tokens and what a month would cost
//   options for compare:  --limit 200  (questions per model, spread over every kind; 0 = all 1000)
//
// A full comparison of two small models is about 0.9 million tokens, a few US cents. On Gemini's
// free tier it is paced to each model's per-minute limit (so slow: about 4 s a question) and uses
// that many of the model's requests for the day (500 for Flash-Lite): keep --limit small there.
import { CASES } from './modules/assistant/accuracy.cases.js';
import { type Understood, understand } from './modules/assistant/engine.js';
import { pick, routing } from './modules/assistant/router.js';
import { AiError, converse, costMicroUsd, priceOf } from './platform/ai/bedrock.js';
import { FREE_TIER, ModelBusy } from './platform/ai/chain.js';
import { generate } from './platform/ai/gemini.js';
import { loadEnv } from './platform/config/env.js';

const env = loadEnv();
// Gemini wins whenever its key is set: Edura no longer uses Bedrock (an old Bedrock key left in .env is ignored).
const useGemini = !!env.GEMINI_API_KEY;
if (!useGemini && !env.AWS_BEARER_TOKEN_BEDROCK) {
  console.error('Set GEMINI_API_KEY (a Google AI Studio key) in .env first.');
  process.exit(1);
}
const cfg = {
  region: env.AWS_BEDROCK_REGION,
  apiKey: env.AWS_BEARER_TOKEN_BEDROCK ?? '',
  timeoutMs: env.AI_TIMEOUT_MS,
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** One question to one model with the provider the keys select. */
async function ask(model: string, r: { system?: string; user: string; maxTokens: number }) {
  if (!useGemini) return converse(cfg, { model, ...r });
  for (let attempt = 0; ; attempt++) {
    try {
      return await generate(env.GEMINI_API_KEY as string, model, r, env.AI_TIMEOUT_MS);
    } catch (e) {
      // A free model that is full for now is waited for; one that is full for the day is given up.
      if (!(e instanceof ModelBusy) || e.daily || attempt >= 4) throw e;
      await sleep(Math.min(e.retryAfterMs + 1000, 65_000));
    }
  }
}
/** Gemini's free tier cannot charge: free unless AI_PRICE_USD_PER_MTOK says what a paid key costs. */
const priceFor = (model: string): [number, number] =>
  useGemini ? (env.AI_PRICE_USD_PER_MTOK ?? [0, 0]) : priceOf(model, env.AI_PRICE_USD_PER_MTOK);
const usd = (micro: number) => `$${(micro / 1e6).toFixed(micro < 1e4 ? 6 : 2)}`;
const [mode, ...rest] = process.argv.slice(2);

async function ping() {
  if (useGemini) {
    console.log(`${env.AI_MODELS.length} models in the chain, asked one by one:\n`);
    let working = 0;
    for (const m of env.AI_MODELS) {
      try {
        const r = await ask(m.id, { user: 'Reply with the single word: ready', maxTokens: 10 });
        working++;
        console.log(
          `  ok    ${m.id}  ${JSON.stringify(r.text.trim())}  ${r.latencyMs} ms  ${r.inputTokens} in / ${r.outputTokens} out`,
        );
      } catch (e) {
        console.log(`  FAIL  ${m.id}  ${(e as Error).message}`);
      }
    }
    console.log(`\n${working} of ${env.AI_MODELS.length} models answered.`);
    if (!working) process.exit(1);
    return;
  }
  const r = await converse(cfg, {
    model: env.AI_MODEL,
    user: 'Reply with the single word: ready',
    maxTokens: 10,
  });
  const cost = costMicroUsd(r.inputTokens, r.outputTokens, priceFor(r.model));
  console.log(
    `Bedrock answered.\n  region  ${cfg.region}\n  model   ${r.model}\n  reply   ${JSON.stringify(r.text.trim())}\n` +
      `  tokens  ${r.inputTokens} in, ${r.outputTokens} out\n  time    ${r.latencyMs} ms\n  cost    about ${usd(cost)}`,
  );
}

const label = (u: Understood) =>
  u.kind === 'intent'
    ? u.intent
    : u.kind === 'guide'
      ? u.guideId
      : u.kind === 'manual'
        ? u.manualId
        : u.kind;

async function compare(models: string[], limit: number) {
  const step = limit > 0 ? Math.max(1, Math.floor(CASES.length / limit)) : 1;
  const cases = CASES.filter((_c, i) => i % step === 0);
  const right = (u: Understood, want: string) =>
    want.split(' ').includes(label(u).replace(/^offtopic$/, 'unsure'));
  const alone = cases.filter(([, q, ctx, want]) => right(understand(q, ctx), want)).length;
  console.log(
    `${cases.length} held-out questions per model. Rahbar's engine alone: ${alone} right (${Math.round((100 * alone) / cases.length)}%).\n`,
  );
  for (const model of models) {
    const price = priceFor(model);
    // One at a time and paced on Gemini's free tier (a few requests a minute); four at a time elsewhere.
    const gap = useGemini ? 60_000 / (FREE_TIER.find((k) => k.id === model)?.rpm ?? 10) : 0;
    const times: number[] = [];
    const tags = new Map<string, [number, number]>();
    let ok = 0;
    let asked = 0;
    let failed = 0;
    let tokIn = 0;
    let tokOut = 0;
    let next = 0;
    // Four at a time: quick, and far below any account's requests-per-minute quota.
    const worker = async () => {
      for (let i = next++; i < cases.length; i = next++) {
        const [tag, q, ctx, want] = cases[i] as (typeof cases)[number];
        let u = understand(q, ctx);
        const r = routing(q, ctx, u);
        if (r) {
          try {
            const a = await ask(model, { system: r.system, user: r.user, maxTokens: 8 });
            if (gap) await sleep(gap);
            asked++;
            tokIn += a.inputTokens;
            tokOut += a.outputTokens;
            times.push(a.latencyMs);
            u = pick(a.text, r, u);
          } catch (e) {
            // A wrong key or model id (or a model out of requests for the day) fails every question
            // the same way: stop at the first.
            if (
              e instanceof AiError &&
              (e.code === 'auth' || e.code === 'model' || (e instanceof ModelBusy && e.daily))
            )
              throw e;
            failed++;
          }
        }
        const hit = right(u, want);
        if (hit) ok++;
        const [h, n] = tags.get(tag) ?? [0, 0];
        tags.set(tag, [h + (hit ? 1 : 0), n + 1]);
      }
    };
    try {
      await Promise.all(Array.from({ length: useGemini ? 1 : 4 }, worker));
    } catch (e) {
      console.log(`${model}\n  could not be used: ${(e as Error).message}\n`);
      continue;
    }
    times.sort((a, b) => a - b);
    const at = (p: number) => times[Math.min(times.length - 1, Math.floor(times.length * p))] ?? 0;
    const each = asked ? costMicroUsd(tokIn, tokOut, price) / asked : 0;
    const share = asked / cases.length;
    console.log(
      `${model}\n` +
        `  accuracy      ${ok}/${cases.length} (${Math.round((1000 * ok) / cases.length) / 10}%)   ${[...tags].map(([t, [h, n]]) => `${t} ${h}/${n}`).join(', ')}\n` +
        `  model calls   ${asked} of ${cases.length} questions (${failed} failed); the rest the engine answered alone\n` +
        `  speed         ${at(0.5)} ms typical, ${at(0.95)} ms slow (95th)\n` +
        `  tokens/call   ${asked ? Math.round(tokIn / asked) : 0} in, ${asked ? (tokOut / asked).toFixed(1) : 0} out at $${price[0]}/$${price[1]} per million\n` +
        `  cost          ${usd(each * 1000)} per 1,000 model calls\n` +
        // These questions are deliberately hard, so real traffic reaches the model less often.
        `  a month       ${[1_000, 10_000, 100_000].map((n) => `${n.toLocaleString('en')} questions ${usd(each * n * share)}`).join(', ')}\n`,
    );
  }
}

try {
  if (mode === 'compare') {
    const at = rest.indexOf('--limit');
    const limit = at >= 0 ? Number(rest[at + 1]) : useGemini ? 100 : 200;
    const models = rest.filter((_a, i) => at < 0 || (i !== at && i !== at + 1));
    if (models.length < 1 || !Number.isInteger(limit) || limit < 0) {
      console.error('Usage: pnpm ai:check compare <model-id> <model-id> ... [--limit 200]');
      process.exit(1);
    }
    await compare(models, limit);
  } else await ping();
} catch (e) {
  console.error(
    e instanceof AiError
      ? `${useGemini ? 'Gemini' : 'Bedrock'} call failed (${e.code}): ${e.message}`
      : e,
  );
  process.exit(1);
}
