import { describe, expect, it } from 'vitest';
import type { Block, Run } from './outline.js';
import { type Item, itemsOf } from './rules.js';

/** "**bold**" marks bold runs. */
const runs = (s: string): Run[] =>
  s
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((t) =>
      t.startsWith('**') ? { text: t.slice(2, -2), bold: true } : { text: t, bold: false },
    );
const p = (s: string): Block => ({ kind: 'p', runs: runs(s) });
const list = (lead: string | null, items: string[], ordered = false): Block => ({
  kind: 'list',
  ordered,
  lead,
  items: items.map(runs),
});
const items = (blocks: Block[], title = 'Level'): Item[] =>
  itemsOf({ title, blocks }).map((f) => f.item);

describe('rules fire only when the answer is certain', () => {
  it.each([
    ['It is a naming word.'], // pronoun subject
    ['A noun is not a doing word.'], // negation
    ['Some animals are pets.'], // quantifier
    ['A bat may be a bird.'], // hedge
    ['Ali is my best friend.'], // personal
    ['The cat is on the mat.'], // place, not a definition
    ['Plants are living things.'], // no article, not bold: not certain enough
    ['Is a noun a naming word?'], // question
  ])('no pair from %s', (s) => {
    expect(items([p(s)]).filter((i) => i.kind === 'pair')).toEqual([]);
  });

  it('"X is a Y" and "X means Y" are pairs; "X is called Y" names Y', () => {
    expect(items([p('The sun is a star.')])).toContainEqual({
      kind: 'pair',
      term: 'sun',
      meaning: 'a star',
      link: 'is',
    });
    expect(items([p('Huge means very big.')])).toContainEqual({
      kind: 'pair',
      term: 'Huge',
      meaning: 'very big',
      link: 'means',
    });
    expect(items([p('A young dog is called a puppy.')])).toContainEqual({
      kind: 'pair',
      term: 'puppy',
      meaning: 'a young dog',
      link: 'means',
    });
  });

  it.each([
    ['Note: plants need water.'], // a label, not a term
    ['Plants need: water, air and sunlight'], // a sentence start, not a name
    ['Time: 10:30'], // two colons
    ['Step 1: wash your hands'],
    ['Noun: a noun is a naming word'], // the meaning gives the answer away
    ['The tall green tree by the river: very old'], // term too long
  ])('no pair from "%s"', (s) => {
    expect(items([p(s)]).filter((i) => i.kind === 'pair')).toEqual([]);
  });

  it('a colon line of short names is a group', () => {
    expect(items([p('Fruits: apple, mango and banana.')])).toEqual([
      { kind: 'group', name: 'Fruits', members: ['apple', 'mango', 'banana'] },
    ]);
  });

  it('a gap needs exactly one short bold stretch, used once', () => {
    expect(items([p('Roots take in **water** from the soil.')])).toEqual([
      { kind: 'gap', before: 'Roots take in ', answer: 'water', after: ' from the soil.' },
    ]);
    expect(items([p('**Roots** take in **water** from the soil.')])).toEqual([]); // two
    expect(items([p('Plants need **water**.')])).toEqual([]); // too short to be fair
    expect(items([p('**Water** is water and we drink water every day.')])).toEqual([]); // repeated
    expect(items([p('**Remember**: wash your hands before you eat.')])).toEqual([]); // a label
    expect(items([p('**The whole sentence is bold here.**')])).toEqual([]);
  });

  it('a bold word split over several runs still counts once', () => {
    const b: Block = {
      kind: 'p',
      runs: [
        { text: 'The ', bold: false },
        { text: 'ste', bold: true },
        { text: 'm', bold: true },
        { text: ' holds the plant up.', bold: false },
      ],
    };
    expect(items([b])).toEqual([
      { kind: 'gap', before: 'The ', answer: 'stem', after: ' holds the plant up.' },
    ]);
  });

  it('groups need a name and short entries that are not sentences', () => {
    expect(items([list('Farm animals:', ['cow', 'hen'])])).toEqual([
      { kind: 'group', name: 'Farm animals', members: ['cow', 'hen'] },
    ]);
    expect(
      items([p('Look at the pictures.'), list('Look at the pictures.', ['cow', 'hen'])]),
    ).toEqual([]);
    expect(items([list('Which is an animal?', ['cat', 'chair'])])).toEqual([]);
    expect(items([list('Plants:', ['Plants need water', 'They grow tall'])])).toEqual([]);
    expect(items([list(null, ['cow', 'hen'])], 'Farm animals')).toEqual([
      { kind: 'group', name: 'Farm animals', members: ['cow', 'hen'] },
    ]);
  });

  it('a list is a sequence only when its name says so, numbered or not', () => {
    expect(
      items([
        list(
          'Steps to plant a seed:',
          ['dig a hole', 'put the seed in', 'cover it', 'water it'],
          true,
        ),
      ]),
    ).toEqual([
      {
        kind: 'sequence',
        name: 'Steps to plant a seed',
        steps: ['dig a hole', 'put the seed in', 'cover it', 'water it'],
      },
    ]);
    // Numbered, but nothing says the order matters: read as a group, never as a sequence.
    expect(items([list('Parts of speech:', ['noun', 'verb', 'adjective'], true)])).toEqual([
      { kind: 'group', name: 'Parts of speech', members: ['noun', 'verb', 'adjective'] },
    ]);
  });

  it('key-word lists give spelling words', () => {
    expect(items([list('Key words:', ['seed', 'root', 'up'])])).toEqual([
      { kind: 'word', word: 'seed', hint: null },
      { kind: 'word', word: 'root', hint: null },
    ]);
  });

  it('a table with a serial-number column and a repeated column gives pairs and groups', () => {
    const t: Block = {
      kind: 'table',
      header: ['S.No', 'Animal', 'Food', 'Eats'],
      rows: [
        ['1', 'lion', 'meat', 'meat eater'],
        ['2', 'cow', 'grass', 'plant eater'],
        ['3', 'tiger', 'deer', 'meat eater'],
      ],
    };
    const got = items([t]);
    expect(got.filter((i) => i.kind === 'pair').map((i) => i.kind === 'pair' && i.meaning)).toEqual(
      ['meat', 'grass', 'deer'],
    );
    expect(got.filter((i) => i.kind === 'group')).toEqual([
      { kind: 'group', name: 'meat eater', members: ['lion', 'tiger'] },
      { kind: 'group', name: 'plant eater', members: ['cow'] },
    ]);
  });
});
