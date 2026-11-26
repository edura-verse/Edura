import { type Candidate, type Ctx, candidates, suggest, type Understood } from './engine.js';

// How Rahbar uses the language model: only to CHOOSE. The engine shortlists the answers this caller
// is allowed, the model reads the question and names one by number, and the answer itself still
// comes from Edura's own handlers and guide text. So the model sees the question and option titles
// (never school records), cannot widen what a role may see, and cannot make an answer up.

/**
 * ponytail: the model picks from the engine's best 40, where the right answer is 96% of the time on
 * the held-out questions (95.5% at 30, 97.4% at 50, 99.7% with all ~140). Raise it if accuracy
 * matters more than the ~10 tokens each extra option costs per question.
 */
const PICK_FROM = 40;
/** At this score the engine alone is right 17 times in 18, so the model is not asked. */
const SURE = 0.9;

const SYSTEM =
  'You route questions for the help chat of Edura, a school management app. Users write in ' +
  'English, Roman Urdu or Urdu, often with typos. Choose the one numbered option that best ' +
  'answers the question. "Show:" options display the asker\'s own live data; the other options ' +
  'explain how to do something or what something means. Reply with the number only. Reply 0 if ' +
  'no option fits or the question is not about the school app.';

export interface Routing {
  ctx: Ctx;
  list: Candidate[];
  system: string;
  user: string;
}

const idOf = (u: Understood) =>
  u.kind === 'intent'
    ? u.intent
    : u.kind === 'guide'
      ? u.guideId
      : u.kind === 'manual'
        ? u.manualId
        : undefined;

/** The question to put to the model, or nothing when the engine's own answer is already safe. */
export function routing(text: string, ctx: Ctx, u: Understood): Routing | undefined {
  const list = candidates(text, ctx, PICK_FROM);
  const top = list[0];
  if (!top || (top.score >= SURE && idOf(u) === top.id)) return undefined;
  const who = ctx.student
    ? 'a student'
    : ctx.guardian
      ? 'a parent'
      : ctx.admin
        ? 'the school administrator'
        : 'a staff member';
  return {
    ctx,
    list,
    system: SYSTEM,
    user: `Asked by ${who}: ${text}\n\n${list.map((c, i) => `${i + 1}. ${c.title.slice(0, 80)}`).join('\n')}`,
  };
}

/** What the model's reply means. Anything that is not a listed number leaves the engine's answer. */
export function pick(reply: string, r: Routing, u: Understood): Understood {
  const m = reply.match(/\d+/);
  if (!m) return u;
  const n = Number(m[0]);
  if (n === 0)
    // Nothing fits: keep a refusal, otherwise say so rather than give the engine's weak guess.
    return u.kind === 'denied' || u.kind === 'unsure'
      ? u
      : { kind: 'unsure', lang: u.lang, suggestions: suggest(r.ctx, u.lang) };
  const c = r.list[n - 1];
  if (!c) return u;
  return c.kind === 'intent'
    ? { kind: 'intent', intent: c.id, lang: u.lang }
    : c.kind === 'guide'
      ? { kind: 'guide', guideId: c.id, lang: u.lang }
      : { kind: 'manual', manualId: c.id, lang: u.lang };
}
