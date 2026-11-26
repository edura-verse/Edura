import { AppError } from '../../../platform/errors/app-error.js';
import { clean, listsFrom, type Piece, type Run, textOf } from './outline.js';

export const MAX_PAGES = 300;

interface Line {
  page: number;
  pageWidth: number;
  y: number;
  x: number;
  right: number;
  size: number;
  runs: Run[];
}
interface TextItem {
  str: string;
  transform: number[];
  width: number;
  fontName: string;
  hasEOL?: boolean;
}

// Word and LibreOffice draw bullets with Symbol / Wingdings glyphs in the private-use range.
const BULLET = /^\s*(?:[•●▪◦○■□►▸✓✔·\uF000-\uF0FF]\s*|[*–-]\s+)(?=\S)/;
const NUMBERED = /^\s*(\d{1,2}|[a-hA-H])[.)]\s+/;
const BOLD_FONT = /bold|black|heavy|semibold|demi/i;

/** Text lines with their font size and bold runs, page by page. No font loading, no network. */
async function readLines(bytes: Uint8Array): Promise<Line[]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc: Awaited<ReturnType<typeof getDocument>['promise']>;
  try {
    doc = await getDocument({
      data: new Uint8Array(bytes),
      useWorkerFetch: false,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      isOffscreenCanvasSupported: false,
      stopAtErrors: false,
      verbosity: 0,
    }).promise;
  } catch {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  try {
    if (doc.numPages > MAX_PAGES) throw new AppError('PAYLOAD_TOO_LARGE');
    const lines: Line[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const pageWidth = page.view[2] ?? 595;
      await page.getOperatorList(); // loads the fonts' real names (to tell bold from regular)
      const bold = new Map<string, boolean>();
      const isBold = (font: string) => {
        let b = bold.get(font);
        if (b === undefined) {
          try {
            b = BOLD_FONT.test(String(page.commonObjs.get(font)?.name ?? ''));
          } catch {
            b = false;
          }
          bold.set(font, b);
        }
        return b;
      };
      let line: Line | null = null;
      for (const raw of content.items as TextItem[]) {
        if (!('str' in raw)) continue;
        const [a = 0, b = 0, , , x = 0, y = 0] = raw.transform;
        const size = Math.round(Math.hypot(a, b) * 2) / 2;
        if (raw.str.trim()) {
          const same = line && Math.abs(line.y - y) < Math.max(1, size * 0.4);
          if (!line || !same) {
            line = { page: n, pageWidth, y, x, right: x, size, runs: [] };
            lines.push(line);
          } else if (x - line.right > size * 0.15) {
            const last = line.runs.at(-1);
            if (last && !last.text.endsWith(' ')) line.runs.push({ text: ' ', bold: false });
          }
          line.runs.push({ text: raw.str, bold: isBold(raw.fontName) });
          line.size = Math.max(line.size, size);
          line.right = Math.max(line.right, x + raw.width);
        }
        if (raw.hasEOL) line = null;
      }
      page.cleanup();
    }
    return lines;
  } finally {
    await doc.destroy();
  }
}

/**
 * Headings come from font size: body text is the size used for most characters; heading sizes
 * are clearly bigger (15%+), short, and rare. The largest such size is a topic, the next a level.
 */
export async function readPdf(bytes: Uint8Array): Promise<Piece[]> {
  let lines = await readLines(bytes);
  // Page numbers and running headers or footers repeated on most pages are not content.
  const pages = new Set(lines.map((l) => l.page)).size;
  const seen = new Map<string, Set<number>>();
  for (const l of lines) {
    const t = textOf(l.runs).toLowerCase();
    seen.set(t, (seen.get(t) ?? new Set()).add(l.page));
  }
  lines = lines.filter((l) => {
    const t = textOf(l.runs);
    if (!t || /^(page\s*)?\d{1,4}$/i.test(t)) return false;
    return !(pages >= 3 && (seen.get(t.toLowerCase())?.size ?? 0) >= pages * 0.5);
  });
  if (!lines.some((l) => /\p{L}{2}/u.test(textOf(l.runs)))) throw new AppError('GAMES_NO_TEXT');

  const chars = new Map<number, number>();
  for (const l of lines) chars.set(l.size, (chars.get(l.size) ?? 0) + textOf(l.runs).length);
  const body = [...chars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const headingLike = (l: Line) => {
    const t = textOf(l.runs);
    return t.split(' ').length <= 12 && !/[.,;]$/.test(t);
  };
  const counts = new Map<number, number>();
  for (const l of lines)
    if (l.size >= body * 1.15 && headingLike(l)) counts.set(l.size, (counts.get(l.size) ?? 0) + 1);
  let sizes = [...counts.entries()]
    .filter(([, c]) => c <= Math.max(1, lines.length * 0.25))
    .map(([s]) => s)
    .sort((a, b) => b - a);
  // One line in the biggest size on the first page, above two other heading sizes: the title.
  const top = sizes[0];
  if (sizes.length >= 3 && counts.get(top as number) === 1) {
    const only = lines.find((l) => l.size === top);
    if (only?.page === 1) sizes = sizes.slice(1);
  }
  const rankOf = (l: Line) => {
    if (!headingLike(l)) return 0;
    const i = sizes.indexOf(l.size);
    return i >= 0 && i < 2 ? i + 1 : 0;
  };

  // A line runs on into the next when it reaches the right margin without ending a sentence.
  const margin = new Map<number, number>();
  for (const l of lines) margin.set(l.page, Math.max(margin.get(l.page) ?? 0, l.right));
  const wraps = (prev: Line, next: Line) =>
    prev.page === next.page &&
    prev.size === next.size &&
    prev.right >= (margin.get(prev.page) ?? 0) * 0.85 &&
    prev.right - prev.x >= prev.pageWidth * 0.55 && // short lines (a list of definitions) never wrap
    !/[.!?:]$/.test(textOf(prev.runs)) &&
    !BULLET.test(textOf(next.runs)) &&
    !NUMBERED.test(textOf(next.runs));
  const join = (into: Run[], more: Run[]) => {
    const last = into.at(-1);
    if (last?.text.endsWith('-') && /^[a-z]/.test(more[0]?.text ?? ''))
      last.text = last.text.slice(0, -1);
    else into.push({ text: ' ', bold: false });
    into.push(...more);
  };
  /** Drops the bullet or number, which may sit in a run of its own ("1." then "seed"). */
  const stripMarker = (runs: Run[], re: RegExp): Run[] => {
    const out = runs.map((r) => ({ ...r }));
    let cut = re.exec(out.map((r) => r.text).join(''))?.[0].length ?? 0;
    for (const r of out) {
      if (!cut) break;
      const n = Math.min(cut, r.text.length);
      r.text = r.text.slice(n);
      cut -= n;
    }
    return out.filter((r) => r.text);
  };

  const pieces: Piece[] = [];
  let items: { runs: Run[]; depth: number; ordered: boolean }[] = [];
  let lead: string | null = null;
  let prev: Line | null = null;
  const flush = () => {
    if (items.length) pieces.push(...listsFrom(items, lead));
    items = [];
  };
  for (const l of lines) {
    const rank = rankOf(l);
    const text = textOf(l.runs);
    if (rank) {
      flush();
      lead = null;
      const last = pieces.at(-1);
      if (prev && rankOf(prev) === rank && last?.kind === 'heading' && prev.page === l.page)
        last.text = clean(`${last.text} ${text}`); // a heading wrapped onto two lines
      else pieces.push({ kind: 'heading', rank, text });
      prev = l;
      continue;
    }
    const bullet = BULLET.test(text);
    const numbered = !bullet && NUMBERED.test(text);
    if (bullet || numbered) {
      items.push({
        runs: stripMarker(l.runs, bullet ? BULLET : NUMBERED),
        depth: 0,
        ordered: numbered,
      });
    } else if (
      prev &&
      !rankOf(prev) &&
      wraps(prev, l) &&
      (items.length > 0 || pieces.at(-1)?.kind === 'p')
    ) {
      const lastItem = items.at(-1);
      const last = pieces.at(-1);
      if (lastItem) join(lastItem.runs, l.runs);
      else if (last?.kind === 'p') {
        join(last.runs, l.runs);
        lead = textOf(last.runs);
      }
    } else {
      flush();
      pieces.push({ kind: 'p', runs: l.runs.map((r) => ({ ...r })) });
      lead = text;
    }
    prev = l;
  }
  flush();
  return pieces;
}
