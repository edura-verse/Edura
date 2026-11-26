import { type Block, clean, type OutLevel, type OutTopic, type Run, textOf } from './outline.js';

/**
 * Rules that turn a level's text into game items. Precision comes first: a rule fires only when
 * the layout of the text makes the answer certain, and anything doubtful is dropped, not guessed.
 * The teacher reviews every item before children see it.
 */
export type Item =
  | {
      kind: 'pair';
      term: string;
      meaning: string;
      /** How the pair was written: a definition ("means"), "X is/are Y", or just side by side. */
      link: 'means' | 'is' | 'are' | 'with';
      /** Table headers, when the pair came from a table: "Animal" and "Baby". */
      termLabel?: string;
      meaningLabel?: string;
    }
  | { kind: 'gap'; before: string; answer: string; after: string }
  | { kind: 'group'; name: string; members: string[] }
  | { kind: 'sequence'; name: string; steps: string[] }
  | { kind: 'word'; word: string; hint: string | null };
export type ItemKind = Item['kind'];
export interface Found {
  item: Item;
  source: string;
}

export const STOP = new Set(
  `a an the and or but if of to in on at by for from with as into onto about over under than then so
  is are was were be been being am do does did has have had can could will would shall should may might
  must this that these those it its it's they them their there here he she his her we our us i me my you
  your who whom which what when where why how not no yes very also too just only all some any each every
  both few many most more less such own same other another`
    .split(/\s+/)
    .filter(Boolean),
);
/** A term ending in one of these is the start of a sentence, not a name: "Plants need: ...". */
const LEAD_VERBS = new Set(
  'need needs include includes contain contains give gives get gets make makes like called means mean use uses eat eats live lives grow grows help helps keep keeps show shows'.split(
    ' ',
  ),
);
const NOT_TERMS =
  /^(note|notes|nb|example|examples|e\.?g|i\.?e|answer|answers|ans|question|questions|q|exercise|activity|remember|tip|tips|hint|date|name|page|class|subject|topic|chapter|lesson|unit|homework|task|fact|facts|definition|definitions|key ?words?|vocabulary|steps?(\s+\d+)?|time|day|teacher|school|marks|total|source|warning|important)$/i;
const GROUP_LEAD = /^(types|kinds|examples|parts|names|groups|sorts)\s+of\s+/i;
const PRONOUN_START =
  /^(it|this|that|these|those|they|he|she|we|i|you|there|here|which|what|who|one|someone|something|everyone|everything)\b/i;
const QUANTIFIER_START = /^(some|many|most|all|few|several|each|every|both|no|any|other|such)\b/i;
const HEDGE =
  /\b(not|never|may|might|can be|could|sometimes|usually|often|perhaps|maybe|generally|mostly)\b|n't\b/i;
const PERSONAL = /\b(i|me|my|mine|we|our|ours|us|you|your|yours)\b/i;
const SEQUENCE_LEAD =
  /\b(steps?|stages?|life ?cycle|sequence|process|procedure|method|how to|in (the )?(right|correct) order)\b/i;
const KEYWORD_LEAD = /\b(key ?words?|vocabulary|spellings?|new words|word bank|sight words)\b/i;
const PREPOSITION_START =
  /^(on|in|at|under|over|near|behind|beside|inside|outside|with|from|to|into)\b/i;

const words = (s: string) => s.split(' ').filter(Boolean);
const lastWord = (s: string) => (words(s).at(-1) ?? '').toLowerCase();
const trimEnd = (s: string) => clean(s).replace(/[\s.;,!]+$/, '');
const stripArticle = (s: string) => s.replace(/^(the|a|an)\s+/i, '');
export const norm = (s: string) =>
  clean(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim();
const hasLetter = (s: string) => /\p{L}/u.test(s);
const containsWord = (hay: string, needle: string) =>
  ` ${norm(hay)} `.includes(` ${norm(needle)} `);

/** A short name: 1-4 words, no sentence punctuation, not ending in a little word or a verb. */
function isTerm(s: string, max = 4): boolean {
  const w = words(s);
  if (!w.length || w.length > max || !hasLetter(s)) return false;
  if (/[.,;!?:()"]/.test(s) || NOT_TERMS.test(s) || GROUP_LEAD.test(s)) return false;
  const last = lastWord(s);
  return !STOP.has(last) && !LEAD_VERBS.has(last) && !PRONOUN_START.test(s);
}
/** A short list entry: 1-5 words, no colon or sentence inside it. */
const VERBISH = new Set(
  'is are was were be been am has have had do does did can could will would shall should may might must'.split(
    ' ',
  ),
);
const isMember = (s: string, max = 5) => {
  const w = words(s);
  return (
    w.length >= 1 &&
    w.length <= max &&
    (hasLetter(s) || /^\d+$/.test(s)) &&
    !/[:;?!]|\.\s/.test(s) &&
    !PRONOUN_START.test(s) &&
    // "run" alone is a doing word; "plants need water" is a sentence, not a name.
    !(
      w.length > 1 && w.some((x) => VERBISH.has(x.toLowerCase()) || LEAD_VERBS.has(x.toLowerCase()))
    )
  );
};

/** "Animals: cow, hen and goat" → the members, when every part is a short name. */
function commaList(s: string): string[] | null {
  const parts = trimEnd(s)
    .split(/,\s*|\s+and\s+/i)
    .map((p) => trimEnd(p))
    .filter(Boolean);
  if (parts.length < 2 || !/,|\sand\s/i.test(s)) return null;
  return parts.every((p) => isMember(p) && words(p).length <= 4) ? parts : null;
}
const looksLikeList = (s: string) => (s.match(/,/g) ?? []).length >= 2;

// ── R1: "Term: meaning" and "Term – meaning" ──────────────────────────────

function colonRule(text: string): Item | null {
  if ((text.match(/:/g) ?? []).length > 1) return null;
  const m = /^(.{1,60}?)\s*(?::\s|\s–\s|\s-\s)\s*(.+)$/.exec(text);
  if (!m) return null;
  const term = trimEnd(m[1] as string);
  const rest = trimEnd(m[2] as string);
  if (!isTerm(term) || !rest || !hasLetter(rest)) return null;
  const list = commaList(rest);
  if (list) return { kind: 'group', name: term, members: list };
  if (looksLikeList(rest)) return null; // a list that is not of short names: unclear, so skipped
  const n = words(rest).length;
  if (n > 30 || /[;?]/.test(rest) || containsWord(rest, term)) return null;
  if (n === 1 && words(term).length > 2) return null;
  return { kind: 'pair', term, meaning: rest, link: n >= 3 ? 'means' : 'with' };
}

// ── R2: "A noun is a naming word", "Big means large", "A baby cat is called a kitten" ──

function isRule(sentence: string, bold: string[]): Item | null {
  const s = sentence.replace(/[.!]+$/, '');
  if (/[?;:]/.test(s) || HEDGE.test(s) || QUANTIFIER_START.test(s) || PRONOUN_START.test(s))
    return null;
  const m =
    /^(?:(the|a|an)\s+)?(.+?)\s+(is called|are called|is known as|are known as|refers to|means|is|are)\s+(.+)$/i.exec(
      s,
    );
  if (!m) return null;
  const article = m[1] ?? '';
  const subject = clean(m[2] as string);
  const verb = (m[3] as string).toLowerCase();
  const object = clean(m[4] as string);
  if (PERSONAL.test(object) || PERSONAL.test(subject)) return null;
  if (verb.endsWith('called') || verb.endsWith('known as')) {
    // "A baby cat is called a kitten": the name is the part after "called".
    const term = trimEnd(stripArticle(object));
    const meaning = clean(`${article ? `${article.toLowerCase()} ` : ''}${subject}`);
    if (!isTerm(term) || words(meaning).length < 2 || words(meaning).length > 12) return null;
    if (containsWord(meaning, term)) return null;
    return { kind: 'pair', term, meaning, link: 'means' };
  }
  const term = subject;
  if (!isTerm(term) || /,/.test(object)) return null;
  const n = words(object).length;
  if (n > 25 || PREPOSITION_START.test(object) || containsWord(object, term)) return null;
  const strong = verb === 'means' || verb === 'refers to';
  const classifies = /^(a|an)\s/i.test(object);
  const isBold = bold.some((b) => norm(b) === norm(term));
  if (!strong && !classifies && !isBold) return null;
  if (n < (classifies ? 2 : 3) && !strong) return null;
  const link = strong ? 'means' : verb === 'are' ? 'are' : 'is';
  return { kind: 'pair', term, meaning: object, link };
}

// ── R3: one bold word in a sentence becomes the gap ───────────────────────

function gapRule(sentence: string, bold: string[]): Item | null {
  if (bold.length !== 1 || /\?$/.test(sentence)) return null;
  const answer = trimEnd(bold[0] as string).replace(/^["'(]+|["')]+$/g, '');
  const n = words(sentence).length;
  if (n < 5 || n > 25) return null;
  const aw = words(answer);
  if (!aw.length || aw.length > 3 || aw.every((w) => STOP.has(w.toLowerCase()))) return null;
  if (aw.length * 2 > n) return null;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(answer)})(?=$|[^\\p{L}\\p{N}])`, 'giu');
  const hits = [...sentence.matchAll(re)];
  if (hits.length !== 1) return null;
  const hit = hits[0] as RegExpMatchArray;
  const start = (hit.index ?? 0) + (hit[1] as string).length;
  const after = sentence.slice(start + answer.length);
  if (/^\s*:/.test(after)) return null; // "Remember: ..." is a label, not a fact
  return { kind: 'gap', before: sentence.slice(0, start), answer, after };
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Sentences of a run list, each with the bold stretches that fall inside it. */
export function sentences(runs: Run[]): { text: string; bold: string[] }[] {
  let text = '';
  const spans: [number, number][] = [];
  for (const r of runs) {
    const t = r.text.replace(/\s+/g, ' ');
    if (r.bold && t.trim()) {
      const last = spans.at(-1);
      if (last && /^\s*$/.test(text.slice(last[1]))) last[1] = text.length + t.length;
      else spans.push([text.length, text.length + t.length]);
    }
    text += t;
  }
  // Cut after . ! ? when a capital letter or number starts the next sentence. Abbreviations
  // ("Mr. Ali") cut too early; the pieces are then too short or odd to pass, the safe way to fail.
  const cuts = [0];
  for (const m of text.matchAll(/[.!?]+(?=\s+["'(]?[\p{Lu}\p{N}])/gu))
    cuts.push((m.index ?? 0) + m[0].length);
  cuts.push(text.length);
  const out: { text: string; bold: string[] }[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const s = cuts[i] as number;
    const e = cuts[i + 1] as number;
    const t = clean(text.slice(s, e));
    if (!t) continue;
    out.push({
      text: t,
      bold: spans
        .filter(([a, b]) => a >= s && b <= e)
        .map(([a, b]) => clean(text.slice(a, b)).replace(/[.,;:!?]+$/, ''))
        .filter(Boolean),
    });
  }
  return out;
}

function fromText(runs: Run[], out: Found[]) {
  const whole = textOf(runs);
  if (!whole) return;
  const colon = colonRule(whole);
  if (colon) {
    out.push({ item: colon, source: whole });
    return;
  }
  for (const s of sentences(runs)) {
    if (s.bold.length && norm(s.bold.join(' ')) === norm(s.text)) continue; // all bold: a label
    const pair = isRule(s.text, s.bold);
    if (pair) out.push({ item: pair, source: s.text });
    const gap = gapRule(s.text, s.bold);
    if (gap) out.push({ item: gap, source: s.text });
  }
}

// ── R4/R6/R7: lists ───────────────────────────────────────────────────────

function fromList(
  b: Extract<Block, { kind: 'list' }>,
  levelTitle: string,
  /** The list sits right under the level heading, so the heading names it. */
  underHeading: boolean,
  out: Found[],
) {
  const items = b.items.map((r) => trimEnd(textOf(r))).filter(Boolean);
  const lead = b.lead ? clean(b.lead) : null;
  const name = lead ?? (underHeading ? levelTitle : null);
  const source = `${lead ? `${lead} ` : ''}${items.join(' · ')}`;
  if (name && KEYWORD_LEAD.test(name)) {
    for (const it of items)
      if (/^[A-Za-z]{3,10}$/.test(it))
        out.push({ item: { kind: 'word', word: it, hint: null }, source });
  }
  if (
    name &&
    SEQUENCE_LEAD.test(name) &&
    items.length >= 3 &&
    items.length <= 8 &&
    items.every((i) => words(i).length <= 15) &&
    new Set(items.map(norm)).size === items.length
  ) {
    out.push({
      item: { kind: 'sequence', name: trimEnd(name.replace(/:$/, '')), steps: items },
      source,
    });
    return;
  }
  const groupName = name && /:$/.test(name) ? trimEnd(name.slice(0, -1)) : name;
  const leadIsName =
    groupName !== null &&
    !/[.?!]$/.test(name ?? '') &&
    words(groupName).length <= 6 &&
    hasLetter(groupName) &&
    !KEYWORD_LEAD.test(groupName);
  if (
    leadIsName &&
    items.length >= 2 &&
    items.length <= 12 &&
    items.every((i) => isMember(i, lead ? 5 : 3)) &&
    new Set(items.map(norm)).size === items.length
  ) {
    out.push({ item: { kind: 'group', name: groupName as string, members: items }, source });
    return;
  }
  // Otherwise each entry is read like a line of text ("Noun: a naming word", bold gaps...).
  for (const r of b.items) fromText(r, out);
}

// ── R5: tables ────────────────────────────────────────────────────────────

function fromTable(b: Extract<Block, { kind: 'table' }>, out: Found[]) {
  let header = b.header.map(clean);
  let rows = b.rows.map((r) => r.map(clean));
  const width = header.length;
  if (width < 2 || rows.length < 2 || rows.some((r) => r.length !== width)) return;
  // A serial-number first column ("S.No", 1, 2, 3...) is dropped.
  if (rows.every((r) => /^\d{1,3}[.)]?$/.test(r[0] as string))) {
    header = header.slice(1);
    rows = rows.map((r) => r.slice(1));
  }
  if (header.length < 2) return;
  const keys = rows.map((r) => r[0] as string);
  const short = (c: string, max: number) => c && words(c).length <= max && hasLetter(c);
  if (!keys.every((k) => short(k, 6)) || new Set(keys.map(norm)).size !== keys.length) return;
  const source = `${header.join(' | ')} …`;
  for (let j = 1; j < header.length; j++) {
    const col = rows.map((r) => r[j] as string);
    if (!col.every((c) => short(c, 6))) continue;
    const distinct = new Set(col.map(norm)).size;
    if (distinct === col.length) {
      rows.forEach((r) => {
        const term = r[0] as string;
        const meaning = r[j] as string;
        if (norm(term) !== norm(meaning))
          out.push({
            item: {
              kind: 'pair',
              term,
              meaning,
              link: 'with',
              termLabel: header[0] || undefined,
              meaningLabel: header[j] || undefined,
            },
            source: `${source} ${term} | ${meaning}`,
          });
      });
    } else if (distinct >= 2 && col.every((c) => words(c).length <= 3)) {
      const groups = new Map<string, string[]>();
      rows.forEach((r) => {
        const v = r[j] as string;
        groups.set(v, [...(groups.get(v) ?? []), r[0] as string]);
      });
      for (const [name, members] of groups)
        out.push({ item: { kind: 'group', name, members }, source: `${source} ${name}` });
    }
  }
}

/** Every item found in one level, in the order of the text. */
export function itemsOf(level: OutLevel): Found[] {
  const out: Found[] = [];
  level.blocks.forEach((b, i) => {
    if (b.kind === 'p') fromText(b.runs, out);
    else if (b.kind === 'list') fromList(b, level.title, i === 0 && !level.intro, out);
    else fromTable(b, out);
  });
  // R7: single-word names from pairs are spelling words too, with the meaning as the clue.
  for (const f of [...out]) {
    const it = f.item;
    if (it.kind === 'pair' && /^[A-Za-z]{3,10}$/.test(it.term))
      out.push({
        item: {
          kind: 'word',
          word: it.term,
          hint: it.meaningLabel
            ? `${it.meaningLabel}: ${it.meaning}`
            : it.link === 'with'
              ? `goes with “${it.meaning}”`
              : it.meaning,
        },
        source: f.source,
      });
  }
  return out;
}

export function keyOf(it: Item): string {
  switch (it.kind) {
    case 'pair':
      return `pair:${norm(it.term)}=${norm(it.meaning)}`;
    case 'gap':
      return `gap:${norm(it.before + it.answer + it.after)}`;
    case 'group':
      return `group:${norm(it.name)}`;
    case 'sequence':
      return `sequence:${norm(it.steps.join('|'))}`;
    case 'word':
      return `word:${norm(it.word)}`;
  }
}

export interface ExtractedTopic {
  title: string;
  levels: { title: string; items: Found[] }[];
}

/**
 * Topics with their levels and items. An item appears once per topic; the same word may be a
 * pair, a gap and a spelling word, which is intended. Intro text that gave nothing is dropped.
 */
export function extract(topics: OutTopic[]): ExtractedTopic[] {
  return topics
    .map((t) => {
      const seen = new Set<string>();
      const levels = t.levels
        .map((l) => ({
          title: l.title,
          intro: l.intro,
          items: itemsOf(l).filter((f) => {
            const k = keyOf(f.item);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          }),
        }))
        .filter((l) => !(l.intro && l.items.length === 0))
        .map(({ title, items }) => ({ title, items }));
      return { title: t.title, levels };
    })
    .filter((t) => t.levels.length > 0);
}
