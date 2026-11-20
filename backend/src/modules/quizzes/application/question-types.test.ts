import { describe, expect, it } from 'vitest';
import {
  isBlank,
  isManual,
  isScorable,
  markFraction,
  normalise,
  parseAnswer,
  parseBody,
  pointsFor,
  QUESTION_TYPES,
  shuffled,
  viewFor,
} from './question-types.js';

const opts = [
  { id: 'a', text: 'Karachi' },
  { id: 'b', text: 'Lahore' },
  { id: 'c', text: 'Islamabad' },
  { id: 'd', text: 'Quetta' },
];

describe('marking, one rule per type', () => {
  it('mcq: only the correct option scores', () => {
    const body = parseBody('mcq', { options: opts, correctId: 'c' });
    expect(markFraction('mcq', body, 'c')).toBe(1);
    expect(markFraction('mcq', body, 'a')).toBe(0);
    expect(markFraction('mcq', body, '')).toBe(0);
  });

  it('multi: right picks minus wrong picks, never below zero', () => {
    const body = parseBody('multi', { options: opts, correctIds: ['a', 'b'] });
    expect(markFraction('multi', body, ['a', 'b'])).toBe(1);
    expect(markFraction('multi', body, ['a'])).toBe(0.5);
    expect(markFraction('multi', body, ['a', 'c'])).toBe(0); // 1 right - 1 wrong
    expect(markFraction('multi', body, ['c', 'd'])).toBe(0); // clamped, not negative
    expect(markFraction('multi', body, [])).toBe(0);
  });

  it('true_false', () => {
    const body = parseBody('true_false', { correct: false });
    expect(markFraction('true_false', body, false)).toBe(1);
    expect(markFraction('true_false', body, true)).toBe(0);
  });

  it('short_answer: trimmed, spacing-insensitive, case-insensitive unless asked', () => {
    const body = parseBody('short_answer', { accepted: ['Islamabad', 'Isloo'] });
    expect(markFraction('short_answer', body, '  islamabad ')).toBe(1);
    expect(markFraction('short_answer', body, 'ISLOO')).toBe(1);
    expect(markFraction('short_answer', body, 'Lahore')).toBe(0);
    const strict = parseBody('short_answer', { accepted: ['NaCl'], caseSensitive: true });
    expect(markFraction('short_answer', strict, 'NaCl')).toBe(1);
    expect(markFraction('short_answer', strict, 'nacl')).toBe(0);
  });

  it('short_answer: Urdu text and Unicode forms compare equal', () => {
    const body = parseBody('short_answer', { accepted: ['اسلام آباد'] });
    expect(markFraction('short_answer', body, 'اسلام   آباد')).toBe(1);
    expect(normalise('é')).toBe(normalise('é')); // composed and decomposed é
  });

  it('fill_blank: partial credit per blank', () => {
    const body = parseBody('fill_blank', {
      text: 'The {{1}} is the capital of {{2}}.',
      blanks: { '1': { accepted: ['Islamabad'] }, '2': { accepted: ['Pakistan'] } },
    });
    expect(markFraction('fill_blank', body, { '1': 'islamabad', '2': 'pakistan' })).toBe(1);
    expect(markFraction('fill_blank', body, { '1': 'islamabad', '2': 'India' })).toBe(0.5);
    expect(markFraction('fill_blank', body, {})).toBe(0);
  });

  it('numeric: within the tolerance, comma decimals accepted, junk scores zero', () => {
    const body = parseBody('numeric', { answer: 3.14, tolerance: 0.01 });
    expect(markFraction('numeric', body, '3.14')).toBe(1);
    expect(markFraction('numeric', body, '3,15')).toBe(1);
    expect(markFraction('numeric', body, '3.2')).toBe(0);
    expect(markFraction('numeric', body, 'pi')).toBe(0);
    expect(markFraction('numeric', body, '')).toBe(0);
    const exact = parseBody('numeric', { answer: 0.3 });
    expect(markFraction('numeric', exact, String(0.1 + 0.2))).toBe(1); // float noise
  });

  it('long_answer needs the teacher; passage is not scorable', () => {
    expect(isManual('long_answer')).toBe(true);
    expect(isScorable('passage')).toBe(false);
    expect(isManual('mcq')).toBe(false);
  });

  it('matching: fraction of pairs matched', () => {
    const body = parseBody('matching', {
      pairs: [
        { id: 'p1', left: 'Lahore', right: 'Punjab' },
        { id: 'p2', left: 'Karachi', right: 'Sindh' },
        { id: 'p3', left: 'Quetta', right: 'Balochistan' },
        { id: 'p4', left: 'Peshawar', right: 'KP' },
      ],
    });
    expect(markFraction('matching', body, { p1: 'p1', p2: 'p2', p3: 'p3', p4: 'p4' })).toBe(1);
    expect(markFraction('matching', body, { p1: 'p1', p2: 'p2', p3: 'p4', p4: 'p3' })).toBe(0.5);
    expect(markFraction('matching', body, { p1: 'p2' })).toBe(0);
  });

  it('ordering: fraction of items in the right position', () => {
    const body = parseBody('ordering', {
      items: [
        { id: 'i1', text: 'First' },
        { id: 'i2', text: 'Second' },
        { id: 'i3', text: 'Third' },
        { id: 'i4', text: 'Fourth' },
      ],
    });
    expect(markFraction('ordering', body, ['i1', 'i2', 'i3', 'i4'])).toBe(1);
    expect(markFraction('ordering', body, ['i1', 'i2', 'i4', 'i3'])).toBe(0.5);
    expect(markFraction('ordering', body, ['i4', 'i3', 'i2', 'i1'])).toBe(0);
  });

  it('categorize: fraction of items in the right bucket', () => {
    const body = parseBody('categorize', {
      buckets: [
        { id: 'fruit', name: 'Fruit' },
        { id: 'veg', name: 'Vegetable' },
      ],
      items: [
        { id: 'x1', text: 'Mango', bucketId: 'fruit' },
        { id: 'x2', text: 'Carrot', bucketId: 'veg' },
        { id: 'x3', text: 'Apple', bucketId: 'fruit' },
        { id: 'x4', text: 'Spinach', bucketId: 'veg' },
      ],
    });
    expect(
      markFraction('categorize', body, { x1: 'fruit', x2: 'veg', x3: 'fruit', x4: 'veg' }),
    ).toBe(1);
    expect(markFraction('categorize', body, { x1: 'fruit', x2: 'fruit' })).toBe(0.25);
  });

  it('a malformed answer scores zero instead of throwing', () => {
    const body = parseBody('multi', { options: opts, correctIds: ['a'] });
    expect(markFraction('multi', body, 'not-an-array')).toBe(0);
    expect(
      markFraction(
        'ordering',
        parseBody('ordering', {
          items: [
            { id: 'a', text: 'A' },
            { id: 'b', text: 'B' },
          ],
        }),
        { x: 1 },
      ),
    ).toBe(0);
  });

  it('points are whole points times the fraction, to two decimals', () => {
    expect(pointsFor(3, 1 / 3)).toBe(1);
    expect(pointsFor(5, 2 / 3)).toBe(3.33);
    expect(pointsFor(4, 0)).toBe(0);
  });
});

describe('authoring validation', () => {
  it('rejects a correct option that is not listed', () => {
    expect(() => parseBody('mcq', { options: opts, correctId: 'zzz' })).toThrow();
  });
  it('rejects duplicate option ids and too few options', () => {
    expect(() =>
      parseBody('mcq', {
        options: [
          { id: 'a', text: 'x' },
          { id: 'a', text: 'y' },
        ],
        correctId: 'a',
      }),
    ).toThrow();
    expect(() => parseBody('mcq', { options: [{ id: 'a', text: 'x' }], correctId: 'a' })).toThrow();
  });
  it('fill_blank: every {{blank}} needs answers and the reverse', () => {
    expect(() => parseBody('fill_blank', { text: 'No blanks here', blanks: {} })).toThrow();
    expect(() =>
      parseBody('fill_blank', { text: 'A {{1}} and {{2}}', blanks: { '1': { accepted: ['x'] } } }),
    ).toThrow();
    expect(() =>
      parseBody('fill_blank', {
        text: 'A {{1}}',
        blanks: { '1': { accepted: ['x'] }, '9': { accepted: ['y'] } },
      }),
    ).toThrow();
  });
  it('categorize: an item may not name a missing bucket', () => {
    expect(() =>
      parseBody('categorize', {
        buckets: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
        items: [
          { id: 'i', text: 'x', bucketId: 'nope' },
          { id: 'j', text: 'y', bucketId: 'a' },
        ],
      }),
    ).toThrow();
  });
  it('answers are validated per type', () => {
    expect(() => parseAnswer('mcq', 5)).toThrow();
    expect(() => parseAnswer('passage', 'x')).toThrow();
    expect(parseAnswer('true_false', true)).toBe(true);
  });
  it('knows every registered type', () => {
    expect(QUESTION_TYPES.length).toBe(12);
  });
});

describe('what a student is shown', () => {
  const samples: [string, unknown][] = [
    ['mcq', { options: opts, correctId: 'c' }],
    ['multi', { options: opts, correctIds: ['a', 'b'] }],
    ['true_false', { correct: true }],
    ['short_answer', { accepted: ['secretword'] }],
    ['fill_blank', { text: 'A {{1}}', blanks: { '1': { accepted: ['secretword'] } } }],
    ['numeric', { answer: 4242, tolerance: 0 }],
    ['long_answer', { rubric: 'secretword rubric' }],
    [
      'matching',
      {
        pairs: [
          { id: 'p1', left: 'L1', right: 'R1' },
          { id: 'p2', left: 'L2', right: 'R2' },
        ],
      },
    ],
    [
      'ordering',
      {
        items: [
          { id: 'i1', text: 'one' },
          { id: 'i2', text: 'two' },
        ],
      },
    ],
    [
      'categorize',
      {
        buckets: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
        items: [
          { id: 'x', text: 'X', bucketId: 'a' },
          { id: 'y', text: 'Y', bucketId: 'b' },
        ],
      },
    ],
  ];
  for (const [type, raw] of samples) {
    it(`${type}: the student view carries no solution`, () => {
      const body = parseBody(type as never, raw);
      const text = JSON.stringify(viewFor(type as never, body, { shuffle: true, seed: 7 }));
      for (const leak of [
        'correctId',
        'correctIds',
        'correct"',
        'accepted',
        'secretword',
        '4242',
        'rubric',
        'bucketId',
        'tolerance',
      ]) {
        expect(text, `${type} leaked ${leak}`).not.toContain(leak);
      }
    });
  }

  it('shuffles are stable for a seed, different between seeds, and keep every item', () => {
    const items = Array.from({ length: 12 }, (_, i) => i);
    expect(shuffled(items, 5)).toEqual(shuffled(items, 5));
    expect(shuffled(items, 5)).not.toEqual(shuffled(items, 6));
    expect([...shuffled(items, 5)].sort((a, b) => a - b)).toEqual(items);
  });

  it('blank answers count as skipped', () => {
    expect(isBlank('short_answer', '  ')).toBe(true);
    expect(isBlank('multi', [])).toBe(true);
    expect(isBlank('fill_blank', { '1': '' })).toBe(true);
    expect(isBlank('true_false', false)).toBe(false);
    expect(isBlank('mcq', 'a')).toBe(false);
  });
});
