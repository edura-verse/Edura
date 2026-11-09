// Shared search: every word of the query must match some field of an item (so "grade 5 ali" finds
// Ali in Grade 5). Exact field matches rank above prefixes, and prefixes above substrings, so
// "12" lists roll no. 12 before a phone number that merely contains 12.

export type Key = string | number | null | undefined;

const norm = (k: Key) => String(k ?? '').toLowerCase();

function wordScore(w: string, fields: string[]): number {
  let best = 0;
  for (const f of fields) {
    if (f === w) return 3;
    if (f.startsWith(w) || f.includes(` ${w}`)) best = 2;
    else if (!best && f.includes(w)) best = 1;
  }
  return best;
}

export function search<T>(q: string, items: T[], keys: (item: T) => Key[], limit = Infinity): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice(0, limit);
  const hits: [number, T][] = [];
  for (const item of items) {
    const fields = keys(item).map(norm).filter(Boolean);
    let score = 0;
    for (const w of words) {
      const s = wordScore(w, fields);
      if (!s) {
        score = 0;
        break;
      }
      score += s;
    }
    if (score) hits.push([score, item]);
  }
  return hits
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit)
    .map((h) => h[1]);
}

/** Phones are stored as +923001234567; people type 03001234567 or 0300 1234567. */
export const phoneKeys = (p: string | null | undefined): Key[] =>
  p ? [p, `0${p.slice(-10)}`, `0${p.slice(-10, -7)}`, p.slice(-7)] : [];
