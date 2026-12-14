// Amazon Bedrock through its Converse API with the built-in fetch, no SDK. Converse has one request
// shape for every text model on Bedrock (Amazon Nova, Anthropic Claude, Meta Llama, Mistral, ...),
// so changing model is changing the id. The API key lives only in the backend environment and is
// sent as a bearer token; it is never logged and never part of an error message.

export interface AiRequest {
  /** A Bedrock model id or inference profile id, e.g. amazon.nova-lite-v1:0. */
  model: string;
  system?: string;
  user: string;
  maxTokens: number;
  /** 0 (the default) gives the same answer to the same question; more is more varied. */
  temperature?: number;
}

export interface AiResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export type AiErrorCode =
  | 'auth' // key missing, wrong, expired, or not allowed to use this model
  | 'model' // model id unknown in this region, or the request was refused as invalid
  | 'throttled'
  | 'timeout'
  | 'unavailable';

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface BedrockConfig {
  region: string;
  apiKey: string;
  timeoutMs: number;
  /** Extra tries after a throttled or failed-on-their-side answer. Timeouts are not retried. */
  retries?: number;
}

const RETRYABLE = new Set([408, 424, 429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function failure(status: number, model: string, region: string, detail: string): AiError {
  const about = `Bedrock answered ${status} for model ${model} in ${region}`;
  if (status === 401 || status === 403)
    return new AiError(
      'auth',
      `${about}: the API key was refused. Check that AWS_BEARER_TOKEN_BEDROCK is current (keys expire), was made for this region, and that its IAM user may invoke this model. ${detail}`,
    );
  if (status === 400 || status === 404)
    return new AiError(
      'model',
      `${about}: the request was not accepted. Check AI_MODEL is a model (or inference profile) id available in this region. ${detail}`,
    );
  if (status === 429)
    return new AiError('throttled', `${about}: too many requests (throttled). ${detail}`);
  return new AiError('unavailable', `${about}. ${detail}`);
}

/** One question, one answer. Throws AiError; the message is safe to log (it never holds the key). */
export async function converse(cfg: BedrockConfig, req: AiRequest): Promise<AiResult> {
  const url = `https://bedrock-runtime.${cfg.region}.amazonaws.com/model/${encodeURIComponent(req.model)}/converse`;
  const body = JSON.stringify({
    messages: [{ role: 'user', content: [{ text: req.user }] }],
    ...(req.system ? { system: [{ text: req.system }] } : {}),
    inferenceConfig: { maxTokens: req.maxTokens, temperature: req.temperature ?? 0 },
  });
  const tries = 1 + (cfg.retries ?? 2);
  let last: AiError | undefined;
  for (let attempt = 0; attempt < tries; attempt++) {
    // 250 ms, 750 ms, ... with jitter, so a throttled burst does not come back in step.
    if (attempt) await sleep(250 * 3 ** (attempt - 1) * (0.5 + Math.random()));
    const started = Date.now();
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (e) {
      if ((e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError')
        throw new AiError('timeout', `Bedrock did not answer within ${cfg.timeoutMs} ms`);
      last = new AiError('unavailable', `Bedrock could not be reached: ${(e as Error).message}`);
      continue;
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      last = failure(res.status, req.model, cfg.region, detail);
      if (RETRYABLE.has(res.status)) continue;
      throw last;
    }
    const data = (await res.json()) as {
      output?: { message?: { content?: { text?: string }[] } };
      usage?: { inputTokens?: number; outputTokens?: number };
    };
    return {
      // Reasoning models put a reasoning block first: the answer is the first block with text.
      text: data.output?.message?.content?.find((c) => typeof c.text === 'string')?.text ?? '',
      model: req.model,
      inputTokens: data.usage?.inputTokens ?? 0,
      outputTokens: data.usage?.outputTokens ?? 0,
      latencyMs: Date.now() - started,
    };
  }
  throw last ?? new AiError('unavailable', 'Bedrock could not be reached');
}

/**
 * On-demand list prices in USD per million tokens [input, output], matched by a part of the model
 * id so regional prefixes (apac., au., global.) price the same. These only feed the ESTIMATE shown
 * in the portal and the spending limits; the AWS bill is the truth. Sydney lists a few percent
 * above US East. A model missing here is priced like the dearest row, so limits trip early rather
 * than late: set AI_PRICE_USD_PER_MTOK="in,out" for an exact figure.
 */
const PRICES: [string, number, number][] = [
  ['amazon.nova-micro', 0.035, 0.14],
  ['amazon.nova-lite', 0.06, 0.24],
  ['amazon.nova-pro', 0.8, 3.2],
  ['anthropic.claude-haiku-4-5', 1, 5],
  ['google.gemma-3-4b', 0.0412, 0.0824],
  ['mistral.ministral-3-3b', 0.103, 0.103],
  ['mistral.ministral-3-8b', 0.1545, 0.1545],
  ['openai.gpt-oss-20b', 0.0721, 0.309],
  ['openai.gpt-oss-120b', 0.1545, 0.618],
  ['qwen.qwen3-32b', 0.1545, 0.618],
];

export function priceOf(model: string, override?: [number, number]): [number, number] {
  if (override) return override;
  const hit = PRICES.find(([key]) => model.includes(key));
  return hit ? [hit[1], hit[2]] : [1, 5];
}

/** Estimated cost in millionths of a US dollar (USD per million tokens = micro-USD per token). */
export const costMicroUsd = (inputTokens: number, outputTokens: number, price: [number, number]) =>
  Math.round(inputTokens * price[0] + outputTokens * price[1]);
