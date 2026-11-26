/**
 * What every document reader produces: a flat stream of headings and content blocks, turned into
 * topics (main headings) and levels (sub-headings). Readers never guess at meaning; the rules in
 * rules.ts do that, from these blocks.
 */
export interface Run {
  text: string;
  bold: boolean;
}
export type Block =
  | { kind: 'p'; runs: Run[] }
  | { kind: 'list'; ordered: boolean; lead: string | null; items: Run[][] }
  | { kind: 'table'; header: string[]; rows: string[][] };
/** rank 1 = a main heading (topic), 2 = a sub-heading (level); deeper ranks are read as text. */
export type Piece = { kind: 'heading'; rank: number; text: string } | Block;

export interface OutLevel {
  title: string;
  blocks: Block[];
  /** Content found before the topic's first sub-heading: dropped later if nothing comes of it. */
  intro?: boolean;
}
export interface OutTopic {
  title: string;
  levels: OutLevel[];
}

/** Whitespace collapsed, quotes and dashes made plain, so rules see one spelling of each. */
export function clean(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[–—−]/g, '–')
    .replace(/[  -​\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export const textOf = (runs: Run[]) => clean(runs.map((r) => r.text).join(''));

/** Builds the outline. With no headings at all, everything is one topic named after the file. */
export function toOutline(pieces: Piece[], fileName: string): OutTopic[] {
  const fallback = clean(fileName.replace(/\.[a-z0-9]+$/i, '')) || 'Topic';
  const topics: OutTopic[] = [];
  let topic: OutTopic | null = null;
  let level: OutLevel | null = null;
  const hasTopics = pieces.some((p) => p.kind === 'heading' && p.rank === 1);
  for (const p of pieces) {
    if (p.kind === 'heading' && p.rank <= 2) {
      const title = clean(p.text).slice(0, 200);
      if (!title) continue;
      if (p.rank === 1) {
        topic = { title, levels: [] };
        topics.push(topic);
        level = null;
        continue;
      }
      if (!topic) {
        // Sub-headings before any main heading: only kept when the file has no main headings.
        if (hasTopics) {
          level = null;
          continue;
        }
        topic = { title: fallback, levels: [] };
        topics.push(topic);
      }
      level = { title, blocks: [] };
      topic.levels.push(level);
      continue;
    }
    const block: Block =
      p.kind === 'heading' ? { kind: 'p', runs: [{ text: p.text, bold: true }] } : p;
    if (!topic) {
      if (hasTopics) continue; // a cover page or title before the first topic
      topic = { title: fallback, levels: [] };
      topics.push(topic);
    }
    if (!level) {
      level = { title: topic.title, blocks: [], intro: true };
      topic.levels.push(level);
    }
    level.blocks.push(block);
  }
  return topics;
}

/**
 * Indented list items become their own list, led by the item they sit under, so
 * "Farm animals" with cow and hen beneath it stays a group of its own.
 */
export function listsFrom(
  items: { runs: Run[]; depth: number; ordered: boolean }[],
  lead: string | null,
): Block[] {
  const top: Run[][] = [];
  const nested: Block[] = [];
  let parent: string | null = null;
  let children: Run[][] = [];
  let childOrdered = false;
  const flush = () => {
    if (children.length)
      nested.push({ kind: 'list', ordered: childOrdered, lead: parent, items: children });
    children = [];
  };
  for (const it of items) {
    if (it.depth === 0 || parent === null) {
      flush();
      top.push(it.runs);
      parent = textOf(it.runs);
    } else {
      childOrdered = it.ordered;
      children.push(it.runs);
    }
  }
  flush();
  const ordered = items.find((i) => i.depth === 0)?.ordered ?? false;
  return [{ kind: 'list', ordered, lead, items: top }, ...nested];
}
