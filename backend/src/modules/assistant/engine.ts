import { GUIDES, type Guide } from './content/guides.js';
import { EXAMPLES, INTENTS, type Intent, SUGGEST_ORDER } from './content/intents.js';
import { MANUAL, type Manual } from './content/manual.js';
import { Knn } from './ml.js';
import { boost, detectLang, grams, type Lang, normalize } from './text.js';

/** Who is asking, taken from the verified session. */
export interface Ctx {
  family: boolean;
  perms: ReadonlySet<string>;
  /** Holds every permission (the owner): may be answered from every portal's part of the manual. */
  admin?: boolean;
  student?: boolean;
  guardian?: boolean;
}

export type Understood =
  | { kind: 'intent'; intent: string; lang: Lang }
  | { kind: 'guide'; guideId: string; lang: Lang }
  | { kind: 'manual'; manualId: string; lang: Lang }
  | { kind: 'denied'; lang: Lang }
  | { kind: 'unsure'; lang: Lang; suggestions: string[] };

// Tuned on held-out phrases. Below INTENT_MIN the question is not one we know.
const INTENT_MIN = 0.4;
const GUIDE_MIN = 0.3;

const MANUAL_MIN = 0.35;
const MANUAL_HANDICAP = 1.25;
const DENIED_MIN = 0.75;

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

// The user guide, as question-to-entry search too (titles, menu paths, first sentences), used when
// no hand-written guide or trained intent fits.
const manualById = new Map<string, Manual>(MANUAL.map((m) => [m.id, m]));
const manualKnn = new Knn(
  MANUAL.flatMap((m) =>
    [m.title, ...m.asks].map((p) => ({ label: m.id, terms: grams(normalize(p)) })),
  ),
  boost,
);

/** Whose part of the manual an entry is: a permission, a portal, or anyone. The owner holds every permission, so sees all. */
export const manualAllowed = (m: Manual, c: Ctx): boolean =>
  c.admin ||
  (m.perm
    ? c.perms.has(m.perm)
    : m.role === 'staff'
      ? !c.family
      : m.role === 'family'
        ? c.family
        : m.role
          ? !!c[m.role]
          : true);

/** Best manual entry this caller may be answered from, for the question without its "how do I" words. */
function fromManual(n: string, c: Ctx, lang: Lang) {
  const hit = manualKnn
    .rank(grams(n))
    .find((r) => manualAllowed(manualById.get(r.label) as Manual, c));
  return hit && hit.score >= MANUAL_MIN
    ? {
        score: hit.score,
        id: hit.label,
        u: { kind: 'manual', manualId: hit.label, lang } as Understood,
      }
    : undefined;
}

/** One thing Rahbar can answer with, as shown to the language model that picks between them. */
export interface Candidate {
  id: string;
  kind: 'intent' | 'guide' | 'manual';
  title: string;
  score: number;
}

const SMALL_TALK: Record<string, string> = {
  greeting: 'A greeting or thanks (hi, salam, shukriya)',
  capabilities: 'What can this help chat do?',
  about: 'Who or what is this help chat (Rahbar)?',
};

/**
 * The answers this caller is allowed, best letter-match first. The language model only ever chooses
 * from this list, so it can never widen what a role may see.
 */
export function candidates(text: string, ctx: Ctx, k: number): Candidate[] {
  const n = normalize(text);
  const q = n.replace(HOW_LATIN, ' ').replace(HOW_URDU, ' ').trim() || n;
  return [
    ...knn
      .rank(grams(n))
      .filter((r) => r.label !== 'offtopic' && allowed(intentById.get(r.label) as Intent, ctx))
      .map((r) => ({
        id: r.label,
        kind: 'intent' as const,
        title:
          SMALL_TALK[r.label] ??
          `Show: ${EXAMPLES[r.label]?.en ?? intentById.get(r.label)?.phrases.en[0]}`,
        score: r.score,
      })),
    ...guideKnn
      .rank(grams(q))
      .filter((r) => allowed(guideById.get(r.label) as Guide, ctx))
      .map((r) => ({
        id: r.label,
        kind: 'guide' as const,
        title: `How to: ${(guideById.get(r.label) as Guide).title.en}`,
        score: r.score,
      })),
    ...manualKnn
      .rank(grams(q))
      .filter((r) => manualAllowed(manualById.get(r.label) as Manual, ctx))
      .map((r) => ({
        id: r.label,
        kind: 'manual' as const,
        title: (manualById.get(r.label) as Manual).title,
        score: r.score / MANUAL_HANDICAP,
      })),
  ]
    .sort((x, y) => y.score - x.score)
    .slice(0, k);
}

// "What is a voucher / what does archive mean / what question types are there": a glossary question, not a data one.
const DEFINE = /\b(what (is|are|does)|meaning|define|explain|types|kinds|matlab)\b|مطلب/;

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
    // Hand-written guides and the user guide compete on score. Near-ties between sides are common
    // ("upload marks": a student's "see results" 0.57 vs a teacher's "publish marks" 0.56), so the
    // caller's role breaks them.
    const docs = [
      ...guideKnn.rank(grams(q)).map((r) => ({
        r,
        min: GUIDE_MIN,
        u: { kind: 'guide', guideId: r.label, lang } as Understood,
        ok: allowed(guideById.get(r.label) as Guide, ctx),
      })),
      ...manualKnn.rank(grams(q)).map((r) => ({
        // The hand-written guides are tuned; the manual must clearly beat them.
        r: { ...r, score: r.score / MANUAL_HANDICAP },
        min: MANUAL_MIN,
        u: { kind: 'manual', manualId: r.label, lang } as Understood,
        ok: manualAllowed(manualById.get(r.label) as Manual, ctx),
      })),
    ]
      .filter((d) => d.r.score >= d.min)
      .sort((x, y) => y.r.score - x.r.score);
    const top = docs[0];
    if (!top) return unsure;
    const mine = docs.find((d) => d.ok);
    return mine && mine.r.score >= top.r.score * 0.9 ? mine.u : { kind: 'denied', lang };
  }

  const ranked = knn.rank(grams(n));
  const top = ranked[0];
  // A glossary word being asked about goes to the user guide; otherwise it only answers what no trained intent does.
  const doc = fromManual(n, ctx, lang);
  if (doc?.id.startsWith('gl-') && DEFINE.test(n)) return doc.u;
  if (!top || top.score < INTENT_MIN || top.label === 'offtopic') return doc?.u ?? unsure;
  const hit = intentById.get(top.label) as Intent;
  if (allowed(hit, ctx)) return { kind: 'intent', intent: hit.id, lang };
  // Same question, the caller's own scope: "which fees are overdue" from a student means their fees.
  const pair = hit.pair ? intentById.get(hit.pair) : undefined;
  if (pair && allowed(pair, ctx)) return { kind: 'intent', intent: pair.id, lang };
  // Not theirs to ask as data, but the guide may still explain it ("Timetables" from an administrator).
  // A weak guide match would be a wrong answer to a question that was refused, so it must be a good one, and a feature page (not a glossary word).
  return doc && /^m\d/.test(doc.id) && doc.score >= DENIED_MIN ? doc.u : { kind: 'denied', lang };
}
