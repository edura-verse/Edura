import { describe, expect, it } from 'vitest';
import {
  buildRounds,
  gamesFor,
  mark,
  quizRounds,
  type Round,
  retryOf,
  type Stored,
  viewOf,
} from './rounds.js';
import type { Item } from './rules.js';

const pair = (term: string, meaning: string): Item => ({
  kind: 'pair',
  term,
  meaning,
  link: 'means',
});
let n = 0;
const st = (levelId: string, item: Item): Stored => ({ id: `i${n++}`, levelId, item });

const opposites = ['big:small', 'hot:cold', 'tall:short', 'happy:sad', 'fast:slow', 'up:down'].map(
  (x) =>
    st('L1', { ...(pair(...(x.split(':') as [string, string])) as object), link: 'with' } as Item),
);
const animals = [
  st('L2', { kind: 'group', name: 'Farm animals', members: ['cow', 'hen', 'goat'] }),
  st('L3', { kind: 'group', name: 'Wild animals', members: ['lion', 'tiger', 'bear'] }),
];
const cycle = st('L4', {
  kind: 'sequence',
  name: 'Life cycle',
  steps: ['egg', 'caterpillar', 'pupa', 'butterfly', 'eggs again'],
});
const spell = ['seed', 'root', 'leaf'].map((w) => st('L5', { kind: 'word', word: w, hint: null }));
const topic = [...opposites, ...animals, cycle, ...spell];

describe('games on offer', () => {
  it('follow what each level has', () => {
    expect(gamesFor(opposites, topic)).toEqual(['memory', 'match', 'quiz', 'truefalse']);
    expect(gamesFor([animals[0] as Stored], topic)).toEqual(['sort']);
    expect(gamesFor([cycle], topic)).toEqual(['order']);
    expect(gamesFor(spell, topic)).toEqual(['word']);
    // Three pairs are not enough for any pair game.
    expect(gamesFor(opposites.slice(0, 3), opposites.slice(0, 3))).toEqual([]);
  });
});

describe('rounds', () => {
  it('never show the answer, and the same seed gives the same play', () => {
    for (const g of ['quiz', 'truefalse', 'match', 'word'] as const) {
      const a = buildRounds(g, opposites, topic, 42);
      expect(a).toEqual(buildRounds(g, opposites, topic, 42));
      for (const r of a) {
        const v = JSON.stringify(viewOf(r));
        expect(v).not.toMatch(/correct|solution/);
        if (r.type === 'word') expect(viewOf(r)).toMatchObject({ say: r.word }); // no hint: spoken
      }
    }
  });

  it('multiple choice has four different options, one right, wrong ones of the same kind', () => {
    for (const r of buildRounds('quiz', opposites, topic, 7)) {
      if (r.type !== 'choice') throw new Error('expected choice');
      expect(new Set(r.options.map((o) => o.text)).size).toBe(4);
      expect(r.options.some((o) => o.id === r.correctId)).toBe(true);
      // Wrong answers come from the opposites, never from the animals or the life cycle.
      const allowed = new Set(
        opposites.flatMap((s) => (s.item.kind === 'pair' ? [s.item.term, s.item.meaning] : [])),
      );
      for (const o of r.options) expect(allowed.has(o.text)).toBe(true);
    }
  });

  it('a false statement pairs a word with a partner that is not its own', () => {
    for (const r of buildRounds('truefalse', opposites, topic, 3)) {
      if (r.type !== 'truefalse') throw new Error('expected truefalse');
      const [term, meaning] = [...r.statement.matchAll(/“([^”]+)”/g)].map((m) => m[1]);
      const real = opposites.find((s) => s.item.kind === 'pair' && s.item.term === term);
      expect(real?.item.kind === 'pair' && real.item.meaning === meaning).toBe(r.correct);
    }
  });

  it('sort uses the level’s group and another group as the second basket', () => {
    const [r] = buildRounds('sort', [animals[0] as Stored], topic, 5);
    if (r?.type !== 'sort') throw new Error('expected sort');
    expect(r.baskets.map((b) => b.text).sort()).toEqual(['Farm animals', 'Wild animals']);
    for (const t of r.things) {
      const basket = r.baskets.find((b) => b.id === r.solution[t.id])?.text;
      const g = animals.find((a) => a.item.kind === 'group' && a.item.name === basket);
      expect(g?.item.kind === 'group' && g.item.members.includes(t.text)).toBe(true);
    }
  });
});

describe('marking', () => {
  const [quiz] = buildRounds('quiz', opposites, topic, 1) as [Extract<Round, { type: 'choice' }>];
  it('choice, word, order and match', () => {
    expect(mark(quiz, quiz.correctId).earned).toBe(1);
    expect(mark(quiz, quiz.options.find((o) => o.id !== quiz.correctId)?.id).earned).toBe(0);
    expect(() => mark(quiz, 'z')).toThrow();

    const [w] = buildRounds('word', spell, topic, 1) as [Extract<Round, { type: 'word' }>];
    expect(mark(w, ` ${w.word.toUpperCase()} `).earned).toBe(1);

    const [o] = buildRounds('order', [cycle], topic, 1) as [Extract<Round, { type: 'order' }>];
    expect(mark(o, o.solution)).toMatchObject({ earned: 5, possible: 5 });
    expect(mark(o, [...o.solution].reverse()).earned).toBe(1); // only the middle step is in place
    expect(() => mark(o, o.solution.slice(1))).toThrow();

    const [m] = buildRounds('match', opposites, topic, 1) as [Extract<Round, { type: 'match' }>];
    expect(mark(m, m.solution)).toMatchObject({ earned: 5, possible: 5 });
    expect(mark(m, {}).earned).toBe(0);
  });

  it('memory: one miss per pair is free, more lower the score, and every pair must be found', () => {
    const [r] = buildRounds('memory', opposites, topic, 1) as [Extract<Round, { type: 'memory' }>];
    const byPair = new Map<string, string[]>();
    for (const c of r.cards) byPair.set(c.pair, [...(byPair.get(c.pair) ?? []), c.id]);
    const hits = [...byPair.values()].map((ids) => [ids[0], ids[1]] as [string, string]);
    const pairs = hits.length;
    expect(mark(r, hits)).toMatchObject({ earned: pairs, possible: pairs });
    const [a, b] = [hits[0] as [string, string], hits[1] as [string, string]];
    const miss: [string, string] = [a[0], b[0]];
    const many = Array.from({ length: pairs + 3 }, () => miss);
    expect(mark(r, [...many, ...hits])).toMatchObject({ earned: pairs, possible: pairs + 3 });
    expect(() => mark(r, hits.slice(1))).toThrow();
    expect(() => mark(r, [a, a])).toThrow(); // a found pair cannot be flipped again
  });
});

describe('topic quiz', () => {
  it('asks each level, at least 2 and at most 5 each, 20 at most, as choice or true/false', () => {
    const levels = [opposites, [animals[0] as Stored], [animals[1] as Stored], [cycle]];
    const rounds = quizRounds(levels, topic, 9);
    for (const id of ['L1']) expect(rounds.filter((r) => r.levelId === id).length).toBe(4); // ceil(15/4)
    expect(rounds.filter((r) => r.levelId === 'L2').length).toBe(1); // one group: one question
    expect(rounds.length).toBeLessThanOrEqual(20);
    for (const r of rounds) expect(['choice', 'truefalse']).toContain(r.type);
  });
});

describe('a round answered wrong comes back', () => {
  it('shuffled, marked as a repeat, and still marked against the same answer', () => {
    const plays = [
      ...buildRounds('quiz', opposites, topic, 3),
      ...buildRounds('truefalse', opposites, topic, 3),
      ...buildRounds('match', opposites, topic, 3),
      ...buildRounds('sort', [animals[0] as Stored], topic, 3),
      ...buildRounds('order', [cycle], topic, 3),
      ...buildRounds('word', spell, topic, 3),
    ];
    expect(new Set(plays.map((r) => r.type))).toEqual(
      new Set(['choice', 'truefalse', 'match', 'sort', 'order', 'word']),
    );
    for (const r of plays) {
      const again = retryOf(r, 9) as Round;
      expect(again.retry).toBe(true);
      expect(again.type).toBe(r.type);
      const right = (x: Round) =>
        x.type === 'choice'
          ? x.correctId
          : x.type === 'truefalse'
            ? x.correct
            : x.type === 'word'
              ? x.word
              : x.type === 'memory'
                ? null
                : x.solution;
      const m = mark(again, right(r));
      expect(m.earned).toBe(m.possible);
      if (again.type === 'order') expect(again.steps.map((s) => s.id)).not.toEqual(again.solution);
      if (again.type === 'word') expect(again.tiles.join('')).not.toBe(again.word);
    }
    expect(retryOf(buildRounds('memory', opposites, topic, 3)[0] as Round, 9)).toBeNull();
  });
});
