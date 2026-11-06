import { GUIDES, type Guide } from './content/guides.js';
import { EXAMPLES, INTENTS, type Intent, SUGGEST_ORDER } from './content/intents.js';
import { Knn } from './ml.js';
import { boost, detectLang, grams, type Lang, normalize } from './text.js';

/** Who is asking, taken from the verified session. */
export interface Ctx {
  family: boolean;
  perms: ReadonlySet<string>;
}

export type Understood =
  | { kind: 'intent'; intent: string; lang: Lang }
  | { kind: 'guide'; guideId: string; lang: Lang }
  | { kind: 'denied'; lang: Lang }
  | { kind: 'unsure'; lang: Lang; suggestions: string[] };

// Tuned on the held-out phrases in engine.test.ts. Below INTENT_MIN the question is not one we know.
const INTENT_MIN = 0.4;
const GUIDE_MIN = 0.3;

const LANGS: Lang[] = ['en', 'ru', 'ur'];
const intentById = new Map<string, Intent>(INTENTS.map((i) => [i.id, i]));
const guideById = new Map<string, Guide>(GUIDES.map((g) => [g.id, g]));

export const allowed = (x: { perm?: string; family?: boolean }, c: Ctx): boolean =>
  x.perm ? c.perms.has(x.perm) : x.family ? c.family : true;

// Training: index every example phrase (milliseconds; nothing to save or go stale).
const knn = new Knn(
  INTENTS.flatMap((i) =>
    LANGS.flatMap((l) => i.phrases[l].map((p) => ({ label: i.id, terms: grams(normalize(p)) }))),
  ),
  boost,
);
// Guides are matched question-to-question (title + sample questions), never against the long
// steps text, where generic words ("create", "new") picked the wrong guide.
const guideKnn = new Knn(
  GUIDES.flatMap((g) =>
    LANGS.flatMap((l) =>
      [g.title[l], ...g.asks[l]].map((p) => ({ label: g.id, terms: grams(normalize(p)) })),
    ),
  ),
  boost,
);

// "How do I...?" questions go to the guides; "how many/how much" stay data questions.
const HOW_LATIN =
  /\b(how (do|can|to|should|could|would|does)|where (do|can|is|are)|steps to|ways to|kaise|kese|kaisay|kaisey|tareeqa|tariqa|kahan)\b/;
const HOW_URDU = /کیسے|طریقہ|کس طرح|کہاں/;
const isHow = (n: string) => HOW_LATIN.test(n) || HOW_URDU.test(n);

/** Example questions this caller may ask, in their language. */
export function suggest(ctx: Ctx, lang: Lang): string[] {
  return SUGGEST_ORDER.filter((id) => allowed(intentById.get(id) as Intent, ctx))
    .slice(0, 4)
    .map((id) => (EXAMPLES[id] as Record<Lang, string>)[lang]);
}

export function understand(text: string, ctx: Ctx): Understood {
  const lang = detectLang(text);
  const n = normalize(text);
  const unsure: Understood = { kind: 'unsure', lang, suggestions: suggest(ctx, lang) };
  if (!n) return unsure;

  if (isHow(n)) {
    const q = n.replace(HOW_LATIN, ' ').replace(HOW_URDU, ' ').trim() || n;
    const ranked = guideKnn.rank(grams(q));
    const top = ranked[0];
    if (!top || top.score < GUIDE_MIN) return unsure;
    // Near-ties between sides are common ("upload marks": a student's "see results" 0.57 vs a
    // teacher's "publish marks" 0.56), so the caller's role breaks them.
    const mine = ranked.find((r) => allowed(guideById.get(r.label) as Guide, ctx));
    return mine && mine.score >= top.score * 0.9
      ? { kind: 'guide', guideId: mine.label, lang }
      : { kind: 'denied', lang };
  }

  const ranked = knn.rank(grams(n));
  const top = ranked[0];
  if (!top || top.score < INTENT_MIN || top.label === 'offtopic') return unsure;
  const hit = intentById.get(top.label) as Intent;
  if (allowed(hit, ctx)) return { kind: 'intent', intent: hit.id, lang };
  // Same question, the caller's own scope: "which fees are overdue" from a student means their fees.
  const pair = hit.pair ? intentById.get(hit.pair) : undefined;
  if (pair && allowed(pair, ctx)) return { kind: 'intent', intent: pair.id, lang };
  return { kind: 'denied', lang };
}
