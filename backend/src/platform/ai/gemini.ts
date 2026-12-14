// Google's Gemini API (generateContent) with the built-in fetch, no SDK. Gemini and Gemma models
// share one request shape, so changing model is changing the id. The API key goes in a header and
// nowhere else: not in the address (addresses end up in logs and traces) and not in any message.
import { AiError, type AiResult } from './bedrock.js';
import { type ChainCall, type ChainRequest, ModelBusy, NoAnswer } from './chain.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
/**
 * A model may think before it answers and the thinking counts against maxOutputTokens: Rahbar asks
 * for 8 tokens, and without room a model that thinks a little would return nothing at all.
 */
const THINKING_HEADROOM = 128;
/** Gemini 3.6 and newer ignore temperature (and will refuse it in a later release). */
const NO_SAMPLING = /^gemini-(3\.([6-9]|\d\d)|[4-9])/;
/**
 * How little a model may think before it answers (Google's thinking table; checked live 2026-12-14:
 * 3.8 Flash answers 400 to "minimal"). Rahbar's answer is one number: thinking only costs time.
 * A model not listed is sent no setting and keeps its own default.
 */
function thinkingLevel(model: string): 'MINIMAL' | 'LOW' | undefined {
  if (/^(gemini-3(\.[156])?-flash|gemma-4)/.test(model)) return 'MINIMAL';
  if (/^gemini-(3\.8|4)-/.test(model)) return 'LOW'; // these have no "minimal"
  return undefined;
}
/** What Google says when no retry time is given: the per-minute counters clear within half a minute. */
const DEFAULT_RETRY_MS = 30_000;

interface Reply {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

function retryDelayMs(details: unknown[]): number {
  for (const d of details) {
    const m = /^(\d+(?:\.\d+)?)s$/.exec((d as { retryDelay?: string })?.retryDelay ?? '');
    if (m) return Math.round(Number(m[1]) * 1000);
  }
  return DEFAULT_RETRY_MS;
}

function failure(status: number, model: string, body: string, key: string): AiError {
  let err: { message?: string; details?: unknown[] } = {};
  try {
    err = (JSON.parse(body) as { error?: typeof err }).error ?? {};
  } catch {
    // not JSON: the status alone decides
  }
  const details = Array.isArray(err.details) ? err.details : [];
  const reasons = JSON.stringify(details);
  const detail = (err.message ?? body).replaceAll(key, '[key]').slice(0, 300);
  const about = `Gemini answered ${status} for model ${model}`;
  // A wrong key is a 400 ("API key not valid"), not a 401.
  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID/.test(reasons) ||
    /API key not valid/i.test(detail)
  )
    return new AiError(
      'auth',
      `${about}: the API key was refused. Check that GEMINI_API_KEY is current and that Google offers the Gemini API free tier to its project (it is not offered in every country). ${detail}`,
    );
  if (status === 429)
    return new ModelBusy(
      `${about}: no requests left (${detail})`,
      retryDelayMs(details),
      /PerDay/i.test(reasons) || /per day/i.test(detail),
    );
  if (status === 400 || status === 404)
    return new AiError(
      'model',
      `${about}: the request was not accepted. Check that the model id exists for the Gemini API. ${detail}`,
    );
  return new AiError('unavailable', `${about}. ${detail}`);
}

/** One question to one model. Throws AiError (ModelBusy / NoAnswer for the two the chain acts on). */
export async function generate(
  apiKey: string,
  model: string,
  req: ChainRequest,
  timeoutMs: number,
): Promise<AiResult> {
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: req.user }] }],
    ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
    generationConfig: {
      maxOutputTokens: req.maxTokens + THINKING_HEADROOM,
      ...(NO_SAMPLING.test(model) ? {} : { temperature: req.temperature ?? 0 }),
      ...(thinkingLevel(model) ? { thinkingConfig: { thinkingLevel: thinkingLevel(model) } } : {}),
    },
  });
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError')
      throw new AiError('timeout', `Gemini model ${model} did not answer within ${timeoutMs} ms`);
    throw new AiError('unavailable', `Gemini could not be reached: ${(e as Error).message}`);
  }
  if (!res.ok) throw failure(res.status, model, await res.text().catch(() => ''), apiKey);
  let data: Reply;
  try {
    data = (await res.json()) as Reply;
  } catch {
    throw new AiError('unavailable', `Gemini model ${model} sent an answer that is not JSON`);
  }
  if (data.promptFeedback?.blockReason)
    throw new NoAnswer(`${model} refused the prompt (${data.promptFeedback.blockReason})`);
  const first = data.candidates?.[0];
  const text = (first?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  if (!text.trim())
    throw new NoAnswer(`${model} gave no text (finishReason ${first?.finishReason ?? 'none'})`);
  const u = data.usageMetadata;
  return {
    text,
    model,
    inputTokens: u?.promptTokenCount ?? 0,
    // Thinking is billed and limited like output.
    outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
    latencyMs: Date.now() - started,
  };
}

export const geminiCall =
  (apiKey: string): ChainCall =>
  (model, req, timeoutMs) =>
    generate(apiKey, model, req, timeoutMs);
