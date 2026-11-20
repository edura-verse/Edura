import { rng, shuffled } from '../../quizzes/application/question-types.js';

/**
 * The early-literacy activities, written as ordinary code and data: no outside service, no media
 * files. Pictures are emoji. Each session is generated from a seed on the server, which keeps the
 * solutions, so a child (or a script) cannot read or forge the answers.
 */
export const ACTIVITIES = [
  { id: 'letters', name: 'Letters', description: 'Recognise letters, capital and small.' },
  { id: 'phonics', name: 'Phonics', description: 'Which word starts with this letter’s sound?' },
  { id: 'vocabulary', name: 'Words and pictures', description: 'Match a picture to its word.' },
  { id: 'reading', name: 'Reading', description: 'Finish the sentence.' },
  { id: 'counting', name: 'Counting', description: 'How many can you see?' },
  { id: 'numbers', name: 'Number words', description: 'Match a number to its word.' },
  { id: 'facts', name: 'Number facts', description: 'Adding and taking away.' },
] as const;
export type ActivityId = (typeof ACTIVITIES)[number]['id'];
export const LEVELS = [1, 2, 3] as const;
export const QUESTIONS_PER_SESSION = 10;
export const isActivity = (a: string): a is ActivityId => ACTIVITIES.some((x) => x.id === a);

export interface Generated {
  id: string;
  prompt: string;
  /** Something large to look at: a letter, a number, a row of pictures. */
  display: string | null;
  options: { id: string; text: string }[];
  correctId: string;
}

const ALPHABET = [...'abcdefghijklmnopqrstuvwxyz'];
/** One clear picture word per starting letter (x is left out: no common picture word starts with it). */
export const PICTURE_WORDS: { word: string; emoji: string }[] = [
  { word: 'apple', emoji: '🍎' },
  { word: 'ball', emoji: '⚽' },
  { word: 'cat', emoji: '🐱' },
  { word: 'dog', emoji: '🐶' },
  { word: 'egg', emoji: '🥚' },
  { word: 'fish', emoji: '🐟' },
  { word: 'goat', emoji: '🐐' },
  { word: 'hat', emoji: '🎩' },
  { word: 'ice', emoji: '🧊' },
  { word: 'juice', emoji: '🧃' },
  { word: 'kite', emoji: '🪁' },
  { word: 'lion', emoji: '🦁' },
  { word: 'moon', emoji: '🌙' },
  { word: 'nose', emoji: '👃' },
  { word: 'orange', emoji: '🍊' },
  { word: 'pig', emoji: '🐷' },
  { word: 'queen', emoji: '👸' },
  { word: 'rain', emoji: '🌧️' },
  { word: 'sun', emoji: '☀️' },
  { word: 'tree', emoji: '🌳' },
  { word: 'umbrella', emoji: '☂️' },
  { word: 'van', emoji: '🚐' },
  { word: 'watch', emoji: '⌚' },
  { word: 'yarn', emoji: '🧶' },
  { word: 'zebra', emoji: '🦓' },
];
/** A sentence with a gap, the word that fits, and two that do not. */
export const SENTENCES: { text: string; answer: string; wrong: [string, string, string] }[] = [
  { text: 'The sun shines in the ___.', answer: 'sky', wrong: ['sea', 'shoe', 'soup'] },
  { text: 'We drink ___ when we are thirsty.', answer: 'water', wrong: ['sand', 'chair', 'stone'] },
  { text: 'A dog says ___.', answer: 'woof', wrong: ['moo', 'quack', 'meow'] },
  { text: 'A cow says ___.', answer: 'moo', wrong: ['meow', 'tweet', 'woof'] },
  { text: 'We wear ___ on our feet.', answer: 'shoes', wrong: ['hats', 'gloves', 'scarves'] },
  { text: 'A fish lives in the ___.', answer: 'water', wrong: ['tree', 'sky', 'cupboard'] },
  { text: 'We sleep in a ___.', answer: 'bed', wrong: ['car', 'boat', 'shoe'] },
  { text: 'A bird has two ___.', answer: 'wings', wrong: ['wheels', 'horns', 'hands'] },
  { text: 'The opposite of hot is ___.', answer: 'cold', wrong: ['red', 'big', 'fast'] },
  { text: 'We read a ___.', answer: 'book', wrong: ['spoon', 'wall', 'door'] },
  { text: 'Eggs come from a ___.', answer: 'hen', wrong: ['dog', 'fish', 'cow'] },
  { text: 'At night we see the ___.', answer: 'moon', wrong: ['rainbow', 'sun', 'rain'] },
];

const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
export function numberWord(n: number): string {
  if (n < 20) return ONES[n] as string;
  if (n === 100) return 'one hundred';
  const t = TENS[Math.floor(n / 10)] as string;
  return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

/** `count` distinct values from `pool`, none of them in `avoid`, in a seeded random order. */
const pick = <T>(pool: readonly T[], count: number, seed: number, avoid: readonly T[] = []): T[] =>
  shuffled(
    pool.filter((x) => !avoid.includes(x)),
    seed,
  ).slice(0, count);

/** Builds a multiple-choice question: the correct text plus distractors, shuffled by the seed. */
function question(
  n: number,
  seed: number,
  prompt: string,
  display: string | null,
  correct: string,
  wrong: string[],
): Generated {
  const texts = shuffled([correct, ...wrong], seed);
  const options = texts.map((text, i) => ({ id: `o${i}`, text }));
  return {
    id: `q${n + 1}`,
    prompt,
    display,
    options,
    correctId: options.find((o) => o.text === correct)?.id as string,
  };
}

/** Ten questions for an activity and level (1 easiest, 3 hardest), the same for the same seed. */
export function generate(activity: ActivityId, level: number, seed: number): Generated[] {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const out: Generated[] = [];
  const s = (i: number) => seed + i * 101;
  const lv = Math.min(3, Math.max(1, Math.round(level)));
  const many = lv === 1 ? 2 : 3; // distractors: three options at level 1, four after

  if (activity === 'letters') {
    const pool = lv === 1 ? ALPHABET.slice(0, 10) : ALPHABET;
    pick(pool, QUESTIONS_PER_SESSION, seed).forEach((c, i) => {
      const wrong = pick(ALPHABET, many, s(i), [c]);
      if (lv === 1) out.push(question(i, s(i), 'Which letter is this?', c, c, wrong));
      else if (lv === 2)
        out.push(
          question(i, s(i), 'Find the small letter for this capital.', c.toUpperCase(), c, wrong),
        );
      else
        out.push(
          question(
            i,
            s(i),
            'Find the capital letter for this small letter.',
            c,
            c.toUpperCase(),
            wrong.map((w) => w.toUpperCase()),
          ),
        );
    });
  } else if (activity === 'phonics') {
    const pool = lv === 1 ? PICTURE_WORDS.slice(0, 12) : PICTURE_WORDS;
    pick(pool, QUESTIONS_PER_SESSION, seed).forEach((w, i) => {
      const wrong = pick(
        PICTURE_WORDS.filter((x) => x.word[0] !== w.word[0]),
        many,
        s(i),
      ).map((x) => x.word);
      out.push(
        question(
          i,
          s(i),
          `Which word starts with the sound of the letter “${(w.word[0] as string).toUpperCase()}”?`,
          null,
          w.word,
          wrong,
        ),
      );
    });
  } else if (activity === 'vocabulary') {
    const pool = lv === 1 ? PICTURE_WORDS.slice(0, 12) : PICTURE_WORDS;
    pick(pool, QUESTIONS_PER_SESSION, seed).forEach((w, i) => {
      const wrong = pick(PICTURE_WORDS, many, s(i), [w]).map((x) => x.word);
      out.push(question(i, s(i), 'What is this?', w.emoji, w.word, wrong));
    });
  } else if (activity === 'reading') {
    pick(SENTENCES, QUESTIONS_PER_SESSION, seed).forEach((x, i) => {
      out.push(
        question(i, s(i), 'Choose the word that fits.', x.text, x.answer, x.wrong.slice(0, many)),
      );
    });
  } else if (activity === 'counting') {
    const top = lv === 1 ? 5 : lv === 2 ? 10 : 20;
    const picture = pick(['🍎', '⭐', '🐟', '🎈', '🚗', '🌼'], 6, seed);
    for (let i = 0; i < QUESTIONS_PER_SESSION; i++) {
      const n = int(1, top);
      const wrong = pick(
        Array.from({ length: top + 2 }, (_, k) => k + 1),
        many,
        s(i),
        [n],
      ).map(String);
      out.push(
        question(
          i,
          s(i),
          'How many can you see?',
          (picture[i % picture.length] as string).repeat(n),
          String(n),
          wrong,
        ),
      );
    }
  } else if (activity === 'numbers') {
    const [lo, hi] = lv === 1 ? [1, 10] : lv === 2 ? [1, 20] : [11, 99];
    const used = new Set<number>();
    for (let i = 0; i < QUESTIONS_PER_SESSION; i++) {
      let n = int(lo, hi);
      while (used.has(n)) n = int(lo, hi);
      used.add(n);
      const wrong = pick(
        Array.from({ length: hi - lo + 1 }, (_, k) => k + lo),
        many,
        s(i),
        [n],
      ).map(numberWord);
      out.push(question(i, s(i), 'Which word is this number?', String(n), numberWord(n), wrong));
    }
  } else {
    const max = lv === 1 ? 10 : 20;
    for (let i = 0; i < QUESTIONS_PER_SESSION; i++) {
      const subtract = lv === 3 && i % 2 === 1;
      const a = subtract ? int(2, max) : int(1, max - 1);
      const b = subtract ? int(1, a) : int(1, max - a);
      const answer = subtract ? a - b : a + b;
      const wrong = pick(
        Array.from({ length: max + 2 }, (_, k) => k),
        many,
        s(i),
        [answer],
      ).map(String);
      out.push(
        question(
          i,
          s(i),
          'What is the answer?',
          `${a} ${subtract ? '−' : '+'} ${b} = ?`,
          String(answer),
          wrong,
        ),
      );
    }
  }
  return out;
}

/** What the child sees: no correct option. */
export const forChild = (qs: Generated[]) => qs.map(({ correctId: _correct, ...q }) => q);
