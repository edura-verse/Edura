import { describe, expect, it } from 'vitest';
import {
  ACTIVITIES,
  forChild,
  generate,
  LEVELS,
  numberWord,
  PICTURE_WORDS,
  QUESTIONS_PER_SESSION,
  SENTENCES,
} from './catalog.js';

const SEEDS = [1, 2, 3, 42, 987_654, 2_147_483_000];

describe('every activity at every level', () => {
  for (const a of ACTIVITIES) {
    for (const level of LEVELS) {
      it(`${a.id} level ${level}: ten well-formed questions, each with exactly one right option`, () => {
        for (const seed of SEEDS) {
          const qs = generate(a.id, level, seed);
          expect(qs).toHaveLength(QUESTIONS_PER_SESSION);
          expect(new Set(qs.map((q) => q.id)).size).toBe(QUESTIONS_PER_SESSION);
          for (const q of qs) {
            const texts = q.options.map((o) => o.text);
            expect(
              new Set(texts).size,
              `${a.id} ${seed} ${q.id} options must be distinct: ${texts}`,
            ).toBe(texts.length);
            expect(new Set(q.options.map((o) => o.id)).size).toBe(texts.length);
            expect(q.options.filter((o) => o.id === q.correctId)).toHaveLength(1);
            expect(texts.length).toBe(level === 1 ? 3 : 4);
            expect(q.prompt.length).toBeGreaterThan(3);
          }
        }
      });
    }
  }

  it('is the same for the same seed and different for another', () => {
    expect(generate('counting', 2, 7)).toEqual(generate('counting', 2, 7));
    expect(generate('counting', 2, 7)).not.toEqual(generate('counting', 2, 8));
  });
});

describe('the answers are actually right', () => {
  const right = (q: { options: { id: string; text: string }[]; correctId: string }) =>
    q.options.find((o) => o.id === q.correctId)?.text as string;

  it('counting: the number of pictures shown is the right answer, within the level’s range', () => {
    for (const [level, top] of [
      [1, 5],
      [2, 10],
      [3, 20],
    ] as const) {
      for (const q of generate('counting', level, 11)) {
        const shown = [...(q.display ?? '')].length; // each picture is one code point
        expect(Number(right(q))).toBe(shown);
        expect(shown).toBeGreaterThanOrEqual(1);
        expect(shown).toBeLessThanOrEqual(top);
      }
    }
  });

  it('number facts: the sum or difference is correct, never negative, within the level’s limit', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        for (const q of generate('facts', level, seed)) {
          const m = /^(\d+) ([+−]) (\d+) = \?$/.exec(q.display ?? '');
          expect(m, q.display ?? '').not.toBeNull();
          const [a, b] = [Number(m?.[1]), Number(m?.[3])];
          const answer = m?.[2] === '+' ? a + b : a - b;
          expect(Number(right(q))).toBe(answer);
          expect(answer).toBeGreaterThanOrEqual(0);
          expect(answer).toBeLessThanOrEqual(level === 1 ? 10 : 20);
          if (level < 3) expect(m?.[2]).toBe('+');
        }
      }
    }
  });

  it('number words: the word is the number', () => {
    for (const level of LEVELS)
      for (const q of generate('numbers', level, 5))
        expect(right(q)).toBe(numberWord(Number(q.display)));
    expect([0, 7, 13, 20, 21, 40, 99, 100].map(numberWord)).toEqual([
      'zero',
      'seven',
      'thirteen',
      'twenty',
      'twenty-one',
      'forty',
      'ninety-nine',
      'one hundred',
    ]);
  });

  it('phonics: the right word starts with the letter named, the others do not', () => {
    for (const level of LEVELS) {
      for (const q of generate('phonics', level, 9)) {
        const letter = /“([A-Z])”/.exec(q.prompt)?.[1]?.toLowerCase() as string;
        expect(right(q)[0]).toBe(letter);
        for (const o of q.options.filter((x) => x.id !== q.correctId))
          expect(o.text[0]).not.toBe(letter);
      }
    }
  });

  it('vocabulary: the picture belongs to the right word', () => {
    for (const level of LEVELS)
      for (const q of generate('vocabulary', level, 3))
        expect(PICTURE_WORDS.find((w) => w.emoji === q.display)?.word).toBe(right(q));
  });

  it('reading: the right word is the one the sentence is written for', () => {
    for (const q of generate('reading', 2, 4))
      expect(SENTENCES.find((s) => s.text === q.display)?.answer).toBe(right(q));
  });

  it('letters: each level asks what it says', () => {
    for (const q of generate('letters', 1, 6)) expect(right(q)).toBe(q.display);
    for (const q of generate('letters', 2, 6))
      expect(right(q)).toBe((q.display ?? '').toLowerCase());
    for (const q of generate('letters', 3, 6))
      expect(right(q)).toBe((q.display ?? '').toUpperCase());
    expect(new Set(generate('letters', 2, 6).map((q) => q.display)).size).toBe(
      QUESTIONS_PER_SESSION,
    ); // no repeats
  });

  it('never gives the child the answer', () => {
    for (const a of ACTIVITIES)
      expect(JSON.stringify(forChild(generate(a.id, 2, 1)))).not.toContain('correctId');
  });
});

describe('the content itself', () => {
  it('has one picture word per starting letter and no duplicates', () => {
    expect(new Set(PICTURE_WORDS.map((w) => w.word[0])).size).toBe(PICTURE_WORDS.length);
    expect(new Set(PICTURE_WORDS.map((w) => w.emoji)).size).toBe(PICTURE_WORDS.length);
  });
  it('has sentences whose three wrong words never include the right one', () => {
    for (const s of SENTENCES) {
      expect(s.wrong).not.toContain(s.answer);
      expect(s.text).toContain('___');
    }
  });
});
