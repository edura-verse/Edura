import { z } from 'zod';
import { invalid } from '../../../platform/errors/app-error.js';
import { rng } from '../../quizzes/application/question-types.js';
import { type Item, norm } from './rules.js';

/** The games, and how much of each kind of item a level needs before the game is offered. */
export const GAMES = [
  { id: 'memory', name: 'Memory Cards', emoji: '🃏', about: 'Flip two cards and find the pairs.' },
  { id: 'match', name: 'Match It', emoji: '🔗', about: 'Put each word with its partner.' },
  { id: 'quiz', name: 'Quiz Show', emoji: '⭐', about: 'Pick the right answer and collect stars.' },
  { id: 'truefalse', name: 'True or False', emoji: '✅', about: 'Is it right or wrong?' },
  { id: 'gap', name: 'Fill the Gap', emoji: '✏️', about: 'Find the missing word.' },
  { id: 'sort', name: 'Sort the Baskets', emoji: '🧺', about: 'Put each thing in its basket.' },
  { id: 'order', name: 'Put in Order', emoji: '🔢', about: 'Put the steps in the right order.' },
  { id: 'word', name: 'Word Builder', emoji: '🔤', about: 'Make the word from the letters.' },
] as const;
export type GameId = (typeof GAMES)[number]['id'];
export const isGame = (g: string): g is GameId => GAMES.some((x) => x.id === g);
const MIN_ROUNDS: Record<GameId, number> = {
  memory: 1,
  match: 1,
  quiz: 5,
  truefalse: 4,
  gap: 3,
  sort: 1,
  order: 1,
  word: 3,
};
/** Pass mark for clearing a level and for the topic quiz. */
export const PASS = 75;
const ROUNDS = 10;
/** A game ends once every round is right; this many repeats at most, so it cannot grow forever. */
export const MAX_RETRIES = 30;

export interface Stored {
  id: string;
  levelId: string;
  item: Item;
}
type Opt = { id: string; text: string };
interface Base {
  levelId: string;
  /** A repeat of a round answered wrong: practice, so it does not count towards the score. */
  retry?: true;
}
export type Round =
  | (Base & {
      type: 'choice';
      itemId: string;
      prompt: string;
      display: string | null;
      options: Opt[];
      correctId: string;
    })
  | (Base & { type: 'truefalse'; itemId: string; statement: string; correct: boolean })
  | (Base & { type: 'match'; left: Opt[]; right: Opt[]; solution: Record<string, string> })
  | (Base & { type: 'memory'; cards: { id: string; text: string; pair: string }[] })
  | (Base & { type: 'sort'; baskets: Opt[]; things: Opt[]; solution: Record<string, string> })
  | (Base & { type: 'order'; itemId: string; name: string; steps: Opt[]; solution: string[] })
  | (Base & { type: 'word'; itemId: string; hint: string | null; word: string; tiles: string[] });

type Rand = () => number;
function shuffle<T>(items: readonly T[], next: Rand): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const options = (texts: string[], next: Rand): Opt[] =>
  shuffle(texts, next).map((text, i) => ({ id: LETTERS[i] as string, text }));
const lower = (s: string) => s.toLowerCase();

type Pair = Extract<Item, { kind: 'pair' }>;
const pairsOf = (xs: Stored[]) =>
  xs.flatMap((s) => (s.item.kind === 'pair' ? [{ ...s, item: s.item }] : []));
const sameTable = (a: Pair, b: Pair) =>
  (a.termLabel ?? '') === (b.termLabel ?? '') && (a.meaningLabel ?? '') === (b.meaningLabel ?? '');

/**
 * Three believable wrong answers: the same kind of thing, this level first, then the topic.
 * None may equal the answer or anything in `exclude`. Fewer than three: no question.
 */
function wrongs(
  answer: string,
  levelPool: string[],
  topicPool: string[],
  exclude: Set<string>,
  next: Rand,
  n = 3,
): string[] | null {
  const out: string[] = [];
  const seen = new Set([norm(answer), ...exclude]);
  for (const c of [...shuffle(levelPool, next), ...shuffle(topicPool, next)]) {
    const k = norm(c);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(c);
    if (out.length === n) return out;
  }
  return null;
}

function pairPrompt(p: Pair, forward: boolean): string {
  const ml = p.meaningLabel ? lower(p.meaningLabel) : null;
  const tl = p.termLabel ? lower(p.termLabel) : 'one';
  if (forward) {
    if (ml) return `What is the ${ml} of “${p.term}”?`;
    if (p.link === 'means') return `What does “${p.term}” mean?`;
    if (p.link === 'with') return `What goes with “${p.term}”?`;
    return `What ${p.link} “${p.term}”?`;
  }
  if (ml) return `Which ${tl} has the ${ml} “${p.meaning}”?`;
  if (p.link === 'means') return `Which word means “${p.meaning}”?`;
  if (p.link === 'with') return `What goes with “${p.meaning}”?`;
  return p.link === 'are' ? `Which ones are ${p.meaning}?` : `Which one is ${p.meaning}?`;
}
function statement(p: Pair, meaning: string): string {
  if (p.meaningLabel) return `The ${lower(p.meaningLabel)} of “${p.term}” is “${meaning}”.`;
  if (p.link === 'means') return `“${p.term}” means “${meaning}”.`;
  if (p.link === 'with') return `“${p.term}” goes with “${meaning}”.`;
  return `“${p.term}” ${p.link} ${meaning}.`;
}

/** One multiple-choice question from an item, or null when it cannot be asked fairly. */
function choiceFor(s: Stored, level: Stored[], topic: Stored[], next: Rand): Round | null {
  const it = s.item;
  const base = { levelId: s.levelId, itemId: s.id };
  if (it.kind === 'pair') {
    const lp = pairsOf(level).filter((x) => sameTable(x.item, it));
    const tp = pairsOf(topic).filter((x) => sameTable(x.item, it));
    const forward = next() < 0.5;
    const answer = forward ? it.meaning : it.term;
    // Other true answers for the same word (or the same meaning) are never offered as wrong.
    const also = new Set(
      tp
        .filter(
          (x) =>
            norm(forward ? x.item.term : x.item.meaning) === norm(forward ? it.term : it.meaning),
        )
        .map((x) => norm(forward ? x.item.meaning : x.item.term)),
    );
    const pick = (xs: typeof lp) => xs.map((x) => (forward ? x.item.meaning : x.item.term));
    const w = wrongs(answer, pick(lp), pick(tp), also, next);
    if (!w) return null;
    const opts = options([answer, ...w], next);
    return {
      ...base,
      type: 'choice',
      prompt: pairPrompt(it, forward),
      display: null,
      options: opts,
      correctId: (opts.find((o) => o.text === answer) as Opt).id,
    };
  }
  if (it.kind === 'gap') {
    const terms = (xs: Stored[]) =>
      xs.flatMap((x) =>
        x.item.kind === 'gap'
          ? [x.item.answer]
          : x.item.kind === 'word'
            ? [x.item.word]
            : x.item.kind === 'pair' && !x.item.termLabel
              ? [x.item.term]
              : [],
      );
    const w = wrongs(it.answer, terms(level), terms(topic), new Set(), next);
    if (!w) return null;
    const opts = options([it.answer, ...w], next);
    return {
      ...base,
      type: 'choice',
      prompt: 'Which word fills the gap?',
      display: `${it.before}____${it.after}`.trim(),
      options: opts,
      correctId: (opts.find((o) => o.text === it.answer) as Opt).id,
    };
  }
  if (it.kind === 'group') {
    const answer = shuffle(it.members, next)[0] as string;
    const mine = new Set(it.members.map(norm));
    const others = (xs: Stored[]) =>
      xs.flatMap((x) => (x.item.kind === 'group' && x.id !== s.id ? x.item.members : []));
    const w = wrongs(answer, others(level), others(topic), mine, next);
    if (!w) return null;
    const opts = options([answer, ...w], next);
    return {
      ...base,
      type: 'choice',
      prompt: `Which one belongs to “${it.name}”?`,
      display: null,
      options: opts,
      correctId: (opts.find((o) => o.text === answer) as Opt).id,
    };
  }
  if (it.kind === 'sequence' && it.steps.length >= 5) {
    const i = Math.floor(next() * (it.steps.length - 1));
    const answer = it.steps[i + 1] as string;
    const pool = it.steps.filter((_, j) => j !== i && j !== i + 1);
    const w = wrongs(answer, pool, [], new Set(), next);
    if (!w) return null;
    const opts = options([answer, ...w], next);
    return {
      ...base,
      type: 'choice',
      prompt: `In “${it.name}”, what comes after “${it.steps[i]}”?`,
      display: null,
      options: opts,
      correctId: (opts.find((o) => o.text === answer) as Opt).id,
    };
  }
  return null;
}

function trueFalseFor(s: Stored, topic: Stored[], next: Rand): Round | null {
  if (s.item.kind !== 'pair') return null;
  const it = s.item;
  const truth = next() < 0.5;
  let meaning = it.meaning;
  if (!truth) {
    const mine = new Set(
      pairsOf(topic)
        .filter((x) => norm(x.item.term) === norm(it.term))
        .map((x) => norm(x.item.meaning)),
    );
    const other = shuffle(pairsOf(topic), next).find(
      (x) => sameTable(x.item, it) && !mine.has(norm(x.item.meaning)),
    );
    if (!other) return null;
    meaning = other.item.meaning;
  }
  return {
    levelId: s.levelId,
    itemId: s.id,
    type: 'truefalse',
    statement: statement(it, meaning),
    correct: truth,
  };
}

/** Pairs whose words and partners are all different, so a board has one right answer. */
function distinctPairs(level: Stored[], next: Rand, max: number) {
  const seen = new Set<string>();
  const out: (Stored & { item: Pair })[] = [];
  for (const p of shuffle(pairsOf(level), next)) {
    const a = norm(p.item.term);
    const b = norm(p.item.meaning);
    if (seen.has(a) || seen.has(b) || a === b) continue;
    seen.add(a);
    seen.add(b);
    out.push(p);
    if (out.length === max) break;
  }
  return out;
}

function sortRound(level: Stored[], topic: Stored[], next: Rand): Round | null {
  const groups = topic.flatMap((s) => (s.item.kind === 'group' ? [{ ...s, item: s.item }] : []));
  // Something listed in two groups cannot be sorted fairly: leave it out.
  const count = new Map<string, number>();
  for (const g of groups)
    for (const m of new Set(g.item.members.map(norm))) count.set(m, (count.get(m) ?? 0) + 1);
  const usable = groups
    .map((g) => ({ ...g, members: g.item.members.filter((m) => count.get(norm(m)) === 1) }))
    .filter((g) => g.members.length > 0);
  const here = new Set(level.map((s) => s.id));
  const mine = shuffle(
    usable.filter((g) => here.has(g.id)),
    next,
  ).slice(0, 3);
  if (!mine.length) return null;
  const baskets = [...mine];
  for (const g of shuffle(
    usable.filter((g) => !here.has(g.id)),
    next,
  )) {
    if (baskets.length >= Math.max(2, Math.min(3, mine.length + 1))) break;
    if (!baskets.some((b) => norm(b.item.name) === norm(g.item.name))) baskets.push(g);
  }
  if (baskets.length < 2) return null;
  const lists = baskets.map((b) => shuffle(b.members, next));
  const things: { text: string; basket: number }[] = [];
  for (let i = 0; things.length < ROUNDS && lists.some((l) => l[i] !== undefined); i++)
    lists.forEach((l, b) => {
      const t = l[i];
      if (t !== undefined && things.length < ROUNDS) things.push({ text: t, basket: b });
    });
  const bOpts = baskets.map((b, i) => ({ id: `b${i}`, text: b.item.name }));
  const order = shuffle(things, next);
  return {
    levelId: mine[0]?.levelId as string,
    type: 'sort',
    baskets: bOpts,
    things: order.map((t, i) => ({ id: `t${i}`, text: t.text })),
    solution: Object.fromEntries(order.map((t, i) => [`t${i}`, `b${t.basket}`])),
  };
}

/** The rounds of one play of a game on a level ([] when the level cannot support the game). */
export function buildRounds(game: GameId, level: Stored[], topic: Stored[], seed: number): Round[] {
  const next = rng(seed);
  const levelId = level[0]?.levelId ?? '';
  let out: Round[] = [];
  switch (game) {
    case 'quiz':
      for (const s of shuffle(level, next)) {
        const r = choiceFor(s, level, topic, next);
        if (r) out.push(r);
        if (out.length === ROUNDS) break;
      }
      break;
    case 'gap':
      for (const s of shuffle(
        level.filter((x) => x.item.kind === 'gap'),
        next,
      )) {
        const r = choiceFor(s, level, topic, next);
        if (r) out.push(r);
        if (out.length === ROUNDS) break;
      }
      break;
    case 'truefalse':
      for (const s of shuffle(pairsOf(level), next)) {
        const r = trueFalseFor(s, topic, next);
        if (r) out.push(r);
        if (out.length === ROUNDS) break;
      }
      break;
    case 'match': {
      const ps = distinctPairs(level, next, ROUNDS);
      if (ps.length < 4) break;
      const boards = ps.length >= 8 ? [ps.slice(0, 5), ps.slice(5)] : [ps.slice(0, 5)];
      out = boards.map((b) => {
        const left = b.map((p, i) => ({ id: `l${i}`, text: p.item.term }));
        const rightOrder = shuffle(
          b.map((p, i) => ({ i, text: p.item.meaning })),
          next,
        );
        return {
          levelId,
          type: 'match' as const,
          left: shuffle(left, next),
          right: rightOrder.map((r, j) => ({ id: `r${j}`, text: r.text })),
          solution: Object.fromEntries(rightOrder.map((r, j) => [`l${r.i}`, `r${j}`])),
        };
      });
      break;
    }
    case 'memory': {
      const ps = distinctPairs(level, next, 6);
      if (ps.length < 4) break;
      const cards = shuffle(
        ps.flatMap((p, i) => [
          { text: p.item.term, pair: `p${i}` },
          { text: p.item.meaning, pair: `p${i}` },
        ]),
        next,
      ).map((c, i) => ({ id: `c${i}`, ...c }));
      out = [{ levelId, type: 'memory', cards }];
      break;
    }
    case 'sort': {
      const r = sortRound(level, topic, next);
      if (r) out = [r];
      break;
    }
    case 'order':
      for (const s of shuffle(level, next)) {
        if (s.item.kind !== 'sequence') continue;
        const steps = s.item.steps.map((text, i) => ({ id: `s${i}`, text }));
        let shown = shuffle(steps, next);
        while (shown.every((x, i) => x.id === `s${i}`)) shown = shuffle(steps, next);
        out.push({
          levelId: s.levelId,
          itemId: s.id,
          type: 'order',
          name: s.item.name,
          steps: shown,
          solution: steps.map((x) => x.id),
        });
        if (out.length === 3) break;
      }
      break;
    case 'word':
      for (const s of shuffle(level, next)) {
        if (s.item.kind !== 'word') continue;
        const word = s.item.word.toLowerCase();
        let tiles = shuffle([...word], next);
        for (let i = 0; i < 5 && tiles.join('') === word; i++) tiles = shuffle([...word], next);
        out.push({
          levelId: s.levelId,
          itemId: s.id,
          type: 'word',
          hint: s.item.hint,
          word,
          tiles,
        });
        if (out.length === ROUNDS) break;
      }
      break;
  }
  return out.length >= MIN_ROUNDS[game] ? out : [];
}

/** Something to shuffle that comes out in a different order when it can. */
function reshuffle<T>(xs: readonly T[], next: Rand, same: (ys: T[]) => boolean): T[] {
  let out = shuffle(xs, next);
  for (let i = 0; i < 5 && same(out); i++) out = shuffle(xs, next);
  return out;
}

/**
 * The same round again, shuffled, for when it was answered wrong. Memory Cards has none: it only
 * ends when every pair is found.
 */
export function retryOf(r: Round, seed: number): Round | null {
  const next = rng(seed);
  const order = (a: { id: string }[]) => a.map((x) => x.id).join();
  switch (r.type) {
    case 'memory':
      return null;
    case 'truefalse':
      return { ...r, retry: true };
    case 'choice':
      return {
        ...r,
        retry: true,
        options: reshuffle(r.options, next, (o) => order(o) === order(r.options)),
      };
    case 'match':
      return { ...r, retry: true, left: shuffle(r.left, next), right: shuffle(r.right, next) };
    case 'sort':
      return { ...r, retry: true, things: shuffle(r.things, next) };
    case 'order':
      return {
        ...r,
        retry: true,
        steps: reshuffle(r.steps, next, (o) => order(o) === r.solution.join()),
      };
    case 'word':
      return { ...r, retry: true, tiles: reshuffle(r.tiles, next, (t) => t.join('') === r.word) };
  }
}

/** The games a level supports with its current items. */
export const gamesFor = (level: Stored[], topic: Stored[]): GameId[] =>
  GAMES.map((g) => g.id).filter((g) => buildRounds(g, level, topic, 1).length > 0);

/**
 * The topic quiz: from each level, ceil(15 / levels) questions (at least 2, at most 5), as
 * multiple choice or true/false, 20 at most. A level with fewer usable questions gives what it has.
 */
export function quizRounds(levels: Stored[][], topic: Stored[], seed: number): Round[] {
  const next = rng(seed);
  const per = Math.min(5, Math.max(2, Math.ceil(15 / Math.max(1, levels.length))));
  const out: Round[] = [];
  for (const level of levels) {
    let taken = 0;
    for (const s of shuffle(level, next)) {
      if (taken === per || out.length === 20) break;
      const r =
        s.item.kind === 'pair' && next() < 0.3
          ? trueFalseFor(s, topic, next)
          : choiceFor(s, level, topic, next);
      if (r) {
        out.push(r);
        taken++;
      }
    }
  }
  return shuffle(out, next);
}

/** What the browser may see of a round: never the answer (Word Builder speaks its word aloud). */
export function viewOf(r: Round) {
  switch (r.type) {
    case 'choice':
      return { type: r.type, prompt: r.prompt, display: r.display, options: r.options };
    case 'truefalse':
      return { type: r.type, statement: r.statement };
    case 'match':
      return { type: r.type, left: r.left, right: r.right };
    // ponytail: Memory Cards needs the pairs in the browser to flip cards back at once; a child
    // with developer tools could clear a level with it, but the topic quiz is marked on the server.
    case 'memory':
      return { type: r.type, cards: r.cards };
    case 'sort':
      return { type: r.type, baskets: r.baskets, things: r.things };
    case 'order':
      return { type: r.type, name: r.name, steps: r.steps };
    case 'word':
      return {
        type: r.type,
        hint: r.hint,
        tiles: r.tiles,
        say: r.hint ? null : r.word,
      };
  }
}

const mapAnswer = z.record(z.string().max(10), z.string().max(10));

/** Marks one answer: points earned out of points possible, and the right answer to show. */
export function mark(
  r: Round,
  answer: unknown,
): { earned: number; possible: number; solution: unknown } {
  switch (r.type) {
    case 'choice': {
      const a = z.string().max(5).parse(answer);
      if (!r.options.some((o) => o.id === a)) throw invalid('answer', 'not one of the options');
      return { earned: a === r.correctId ? 1 : 0, possible: 1, solution: r.correctId };
    }
    case 'truefalse': {
      const a = z.boolean().parse(answer);
      return { earned: a === r.correct ? 1 : 0, possible: 1, solution: r.correct };
    }
    case 'match':
    case 'sort': {
      const a = mapAnswer.parse(answer);
      const keys = Object.keys(r.solution);
      const earned = keys.filter((k) => a[k] === r.solution[k]).length;
      return { earned, possible: keys.length, solution: r.solution };
    }
    case 'order': {
      const a = z.array(z.string().max(10)).max(20).parse(answer);
      if (
        a.length !== r.solution.length ||
        new Set(a).size !== a.length ||
        !a.every((x) => r.solution.includes(x))
      )
        throw invalid('answer', 'put every step in a place');
      return {
        earned: a.filter((x, i) => x === r.solution[i]).length,
        possible: r.solution.length,
        solution: r.solution,
      };
    }
    case 'word': {
      const a = z.string().max(40).parse(answer).trim().toLowerCase();
      return { earned: a === r.word ? 1 : 0, possible: 1, solution: r.word };
    }
    case 'memory': {
      // The flips are replayed here. Up to one miss per pair is free (the cards start hidden, so
      // some misses are luck); each miss beyond that counts against the score.
      const attempts = z
        .array(z.tuple([z.string().max(5), z.string().max(5)]))
        .max(300)
        .parse(answer);
      const pairOf = new Map(r.cards.map((c) => [c.id, c.pair]));
      const matched = new Set<string>();
      let misses = 0;
      for (const [a, b] of attempts) {
        const pa = pairOf.get(a);
        const pb = pairOf.get(b);
        if (!pa || !pb || a === b || matched.has(a) || matched.has(b))
          throw invalid('answer', 'not a possible flip');
        if (pa === pb) {
          matched.add(a);
          matched.add(b);
        } else misses++;
      }
      if (matched.size !== r.cards.length) throw invalid('answer', 'find every pair first');
      const pairs = r.cards.length / 2;
      return { earned: pairs, possible: pairs + Math.max(0, misses - pairs), solution: null };
    }
  }
}
