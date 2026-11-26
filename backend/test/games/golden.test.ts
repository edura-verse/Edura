import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readCourseFile } from '../../src/modules/games/application/read.js';
import { extract, type Item } from '../../src/modules/games/application/rules.js';
import { makeDocx, makePptx } from './make-office.js';
import { makePdf } from './make-pdf.js';

/**
 * The golden set: sample school files and, written by hand, exactly the items each must give.
 * Any extra item is a precision failure (a question nobody asked for, possibly wrong); a missing
 * one is a recall failure. A wrong item found in real use becomes a new case here first.
 */
async function outline(bytes: Uint8Array, name: string) {
  return extract(await readCourseFile(bytes, name)).map((t) => ({
    title: t.title,
    levels: t.levels.map((l) => ({ title: l.title, items: l.items.map((f) => f.item) })),
  }));
}
const pair = (
  term: string,
  meaning: string,
  link: 'means' | 'is' | 'are' | 'with',
  labels?: [string, string],
): Item => ({
  kind: 'pair',
  term,
  meaning,
  link,
  ...(labels ? { termLabel: labels[0], meaningLabel: labels[1] } : {}),
});
const word = (w: string, hint: string | null): Item => ({ kind: 'word', word: w, hint });

describe('golden set', () => {
  it('English (Word): headings, a bold definition, a group, an opposites table', async () => {
    const bytes = makeDocx([
      { title: 'English Class 2' },
      { h1: 'Nouns' },
      { h2: 'Naming words' },
      { p: 'A **noun** is a naming word.' },
      { p: 'Ali has a cat.' },
      { p: 'Examples of nouns:' },
      { bullet: 'boy' },
      { bullet: 'girl' },
      { bullet: 'school' },
      { bullet: 'book' },
      { h2: 'Opposites' },
      {
        table: [
          ['Word', 'Opposite'],
          ['big', 'small'],
          ['hot', 'cold'],
          ['tall', 'short'],
          ['happy', 'sad'],
        ],
      },
      { h1: 'Verbs' },
      { h2: 'Doing words' },
      { bullet: 'run' },
      { bullet: 'jump' },
      { bullet: 'eat' },
      { bullet: 'sleep' },
      { p: 'Verb: a doing word' },
      { p: 'She runs fast.' },
      { p: 'Some birds can swim.' },
      // A list after an unrelated sentence is not named after the level: no group from it.
      { bullet: 'apple' },
      { bullet: 'chair' },
    ]);
    const labels: [string, string] = ['Word', 'Opposite'];
    expect(await outline(bytes, 'english.docx')).toEqual([
      {
        title: 'Nouns',
        levels: [
          {
            title: 'Naming words',
            items: [
              pair('noun', 'a naming word', 'is'),
              { kind: 'gap', before: 'A ', answer: 'noun', after: ' is a naming word.' },
              {
                kind: 'group',
                name: 'Examples of nouns',
                members: ['boy', 'girl', 'school', 'book'],
              },
              word('noun', 'a naming word'),
            ],
          },
          {
            title: 'Opposites',
            items: [
              pair('big', 'small', 'with', labels),
              pair('hot', 'cold', 'with', labels),
              pair('tall', 'short', 'with', labels),
              pair('happy', 'sad', 'with', labels),
              word('big', 'Opposite: small'),
              word('hot', 'Opposite: cold'),
              word('tall', 'Opposite: short'),
              word('happy', 'Opposite: sad'),
            ],
          },
        ],
      },
      {
        title: 'Verbs',
        levels: [
          {
            title: 'Doing words',
            items: [
              { kind: 'group', name: 'Doing words', members: ['run', 'jump', 'eat', 'sleep'] },
              pair('Verb', 'a doing word', 'means'),
              word('Verb', 'a doing word'),
            ],
          },
        ],
      },
    ]);
  });

  it('Science (PowerPoint): section slides, bold gaps, a life cycle, groups, a table', async () => {
    const bytes = makePptx([
      { title: 'Plants' },
      {
        title: 'Parts of a plant',
        bullets: [
          'Roots take in **water** from the soil.',
          'Leaves make food for the plant.',
          'The **stem** holds the plant up.',
        ],
      },
      {
        title: 'Life cycle of a plant',
        bullets: ['seed', 'sprout', 'seedling', 'young plant', 'flowering plant'],
      },
      { title: 'Animals' },
      { title: 'Farm animals', bullets: ['cow', 'hen', 'goat', 'sheep'] },
      { title: 'Wild animals', bullets: ['lion', 'tiger', 'bear'] },
      {
        title: 'Baby animals',
        table: [
          ['Animal', 'Baby'],
          ['cow', 'calf'],
          ['cat', 'kitten'],
          ['dog', 'puppy'],
          ['hen', 'chick'],
        ],
        text: ['A baby cat is called a kitten.'],
      },
    ]);
    const labels: [string, string] = ['Animal', 'Baby'];
    expect(await outline(bytes, 'science.pptx')).toEqual([
      {
        title: 'Plants',
        levels: [
          {
            title: 'Parts of a plant',
            items: [
              { kind: 'gap', before: 'Roots take in ', answer: 'water', after: ' from the soil.' },
              { kind: 'gap', before: 'The ', answer: 'stem', after: ' holds the plant up.' },
            ],
          },
          {
            title: 'Life cycle of a plant',
            items: [
              {
                kind: 'sequence',
                name: 'Life cycle of a plant',
                steps: ['seed', 'sprout', 'seedling', 'young plant', 'flowering plant'],
              },
            ],
          },
        ],
      },
      {
        title: 'Animals',
        levels: [
          {
            title: 'Farm animals',
            items: [
              { kind: 'group', name: 'Farm animals', members: ['cow', 'hen', 'goat', 'sheep'] },
            ],
          },
          {
            title: 'Wild animals',
            items: [{ kind: 'group', name: 'Wild animals', members: ['lion', 'tiger', 'bear'] }],
          },
          {
            title: 'Baby animals',
            items: [
              pair('kitten', 'a baby cat', 'means'),
              pair('cow', 'calf', 'with', labels),
              pair('cat', 'kitten', 'with', labels),
              pair('dog', 'puppy', 'with', labels),
              pair('hen', 'chick', 'with', labels),
              word('kitten', 'a baby cat'),
              word('cow', 'Baby: calf'),
              word('cat', 'Baby: kitten'),
              word('dog', 'Baby: puppy'),
              word('hen', 'Baby: chick'),
            ],
          },
        ],
      },
    ]);
  });

  it('Maths (PDF): headings from font size, definitions, number groups, no page numbers', async () => {
    const bytes = makePdf([
      [
        ['Shapes', 20, true],
        ['Flat shapes', 15, true],
        ['Circle: a round shape with no corners', 11],
        ['Square: a shape with four equal sides', 11],
        ['Triangle: a shape with three sides', 11],
        ['1', 9],
      ],
      [
        ['Numbers', 20, true],
        ['Even and odd', 15, true],
        ['Even numbers: 2, 4, 6 and 8', 11],
        ['Odd numbers: 1, 3, 5 and 7', 11],
        ['2', 9],
      ],
    ]);
    expect(await outline(bytes, 'maths.pdf')).toEqual([
      {
        title: 'Shapes',
        levels: [
          {
            title: 'Flat shapes',
            items: [
              pair('Circle', 'a round shape with no corners', 'means'),
              pair('Square', 'a shape with four equal sides', 'means'),
              pair('Triangle', 'a shape with three sides', 'means'),
              word('Circle', 'a round shape with no corners'),
              word('Square', 'a shape with four equal sides'),
              word('Triangle', 'a shape with three sides'),
            ],
          },
        ],
      },
      {
        title: 'Numbers',
        levels: [
          {
            title: 'Even and odd',
            items: [
              { kind: 'group', name: 'Even numbers', members: ['2', '4', '6', '8'] },
              { kind: 'group', name: 'Odd numbers', members: ['1', '3', '5', '7'] },
            ],
          },
        ],
      },
    ]);
  });

  // Real files written by LibreOffice from science-libreoffice.html (Word output, then PDF from it).
  const short = (it: Item) => {
    switch (it.kind) {
      case 'pair':
        return `pair ${it.term} = ${it.meaning}`;
      case 'gap':
        return `gap ${it.before}[${it.answer}]${it.after}`;
      case 'group':
        return `group ${it.name}: ${it.members.join(', ')}`;
      case 'sequence':
        return `sequence ${it.name}: ${it.steps.join(' > ')}`;
      case 'word':
        return `word ${it.word}`;
    }
  };
  const flat = async (file: string) =>
    (
      await outline(
        new Uint8Array(readFileSync(new URL(`fixtures/${file}`, import.meta.url))),
        file,
      )
    ).flatMap((t) => t.levels.flatMap((l) => [`${t.title} / ${l.title}`, ...l.items.map(short)]));
  const PLANTS = [
    'Plants / Parts of a plant',
    'gap Roots take in [water] from the soil.',
    'gap The [stem] carries water to the leaves.',
    'pair Root = the part of a plant that grows under the ground',
    'pair Leaf = the green part of a plant that makes food',
    'pair Flower = the colourful part of a plant that makes seeds',
    'pair Stem = the part that holds the plant up',
    'word Root',
    'word Leaf',
    'word Flower',
    'word Stem',
    'Plants / What plants need',
    'group Plants need these things to grow: water, sunlight, air, soil',
    'Plants / Life cycle of a plant',
    'sequence Life cycle of a plant: seed > sprout > seedling > young plant > flowering plant',
  ];
  const FARM = [
    'Animals / Farm and wild animals',
    'group Farm animals: cow, hen, goat, sheep',
    'group Wild animals: lion, tiger, bear, wolf',
    'pair herbivore = an animal that eats only plants',
    'gap A [herbivore] is an animal that eats only plants.',
    'pair calf = a young cow',
    'word habitat',
    'word shelter',
    'word food',
    'word herbivore',
    'word calf',
  ];
  const HOMES = ['bird = nest', 'bee = hive', 'lion = den', 'horse = stable', 'dog = kennel'];

  it('a real Word file (LibreOffice): everything, the table included', async () => {
    expect(await flat('science-libreoffice.docx')).toEqual([
      ...PLANTS,
      'Animals / Animal homes',
      ...HOMES.map((x) => `pair ${x}`),
      ...HOMES.map((x) => `word ${x.split(' ')[0]}`),
      ...FARM,
    ]);
  });

  it('the same file as a real PDF: Symbol-font bullets and split "1." markers; tables are skipped', async () => {
    expect(await flat('science-libreoffice.pdf')).toEqual([
      ...PLANTS,
      'Animals / Animal homes',
      ...FARM,
    ]);
  });
});
