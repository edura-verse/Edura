import { unzipSync } from 'fflate';
import { AppError } from '../../../platform/errors/app-error.js';
import { type Block, listsFrom, type Piece, type Run, textOf } from './outline.js';

/**
 * Word (.docx) and PowerPoint (.pptx) files are zip archives of XML. Only the few parts needed are
 * unzipped, each within a size limit, and the XML is scanned with plain patterns: no XML parser,
 * so no entity expansion (XXE) is possible.
 */
const MAX_PART = 30 * 1024 * 1024;
const MAX_TOTAL = 60 * 1024 * 1024;
export const MAX_SLIDES = 300;
const MAX_BLOCKS = 5000;

export function unzipParts(bytes: Uint8Array, want: (name: string) => boolean) {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        if (!want(f.name)) return false;
        total += f.originalSize;
        if (f.originalSize > MAX_PART || total > MAX_TOTAL) throw new AppError('PAYLOAD_TOO_LARGE');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
}
const utf8 = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : '');

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(
          e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)),
        )
      : (ENTITIES[e.toLowerCase()] ?? ''),
  );
const attr = (tag: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const all = (xml: string, re: RegExp) => xml.match(re) ?? [];
const isOn = (v: string | null) => v === null || !/^(0|false|off|none)$/i.test(v);

// ── Word ──────────────────────────────────────────────────────────────────

interface StyleInfo {
  heading: number | null; // 1 = Heading 1 ...; 0 = the document Title
  list: 'bullet' | 'number' | null;
  toc: boolean;
}

function wordStyles(xml: string): Map<string, StyleInfo> {
  const raw = new Map<string, { name: string; basedOn: string | null; outline: number | null }>();
  for (const s of all(xml, /<w:style\b[\s\S]*?<\/w:style>/g)) {
    const id = attr(s, 'w:styleId');
    if (!id) continue;
    const name = (attr(/<w:name\b[^>]*>/.exec(s)?.[0] ?? '', 'w:val') ?? id).toLowerCase();
    const based = attr(/<w:basedOn\b[^>]*>/.exec(s)?.[0] ?? '', 'w:val');
    const ol = attr(/<w:outlineLvl\b[^>]*>/.exec(s)?.[0] ?? '', 'w:val');
    raw.set(id, { name, basedOn: based, outline: ol === null ? null : Number(ol) });
  }
  const out = new Map<string, StyleInfo>();
  const resolve = (id: string, depth = 0): StyleInfo => {
    const done = out.get(id);
    if (done) return done;
    const r = raw.get(id);
    const name = r?.name ?? id.toLowerCase();
    const h = /^heading\s*(\d)$/.exec(name);
    let heading: number | null = h
      ? Number(h[1])
      : name === 'title'
        ? 0
        : r?.outline != null && r.outline < 9
          ? r.outline + 1
          : null;
    if (heading === null && r?.basedOn && depth < 10)
      heading = resolve(r.basedOn, depth + 1).heading;
    const info: StyleInfo = {
      heading,
      list: /list ?bullet/.test(name) ? 'bullet' : /list ?number/.test(name) ? 'number' : null,
      toc: /^toc/.test(name),
    };
    out.set(id, info);
    return info;
  };
  for (const id of raw.keys()) resolve(id);
  return out;
}

/** numId -> level -> whether that list level is numbered (not bullets). */
function wordNumbering(xml: string) {
  const abstract = new Map<string, Map<number, boolean>>();
  for (const a of all(xml, /<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g)) {
    const lv = new Map<number, boolean>();
    for (const l of all(a, /<w:lvl\b[\s\S]*?<\/w:lvl>/g)) {
      const fmt = attr(/<w:numFmt\b[^>]*>/.exec(l)?.[0] ?? '', 'w:val') ?? 'bullet';
      lv.set(Number(attr(l, 'w:ilvl') ?? 0), fmt !== 'bullet' && fmt !== 'none');
    }
    abstract.set(attr(a, 'w:abstractNumId') ?? '', lv);
  }
  const nums = new Map<string, Map<number, boolean>>();
  for (const n of all(xml, /<w:num\b[\s\S]*?<\/w:num>/g)) {
    const ab = attr(/<w:abstractNumId\b[^>]*>/.exec(n)?.[0] ?? '', 'w:val') ?? '';
    nums.set(attr(n, 'w:numId') ?? '', abstract.get(ab) ?? new Map());
  }
  return nums;
}

function wordRuns(p: string): Run[] {
  const runs: Run[] = [];
  for (const r of all(p, /<w:r\b[\s\S]*?<\/w:r>/g)) {
    const pr = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(r)?.[0] ?? '';
    const b = /<w:b(\s[^>]*)?\/>/.exec(pr);
    const hl = /<w:highlight\b[^>]*>/.exec(pr);
    const bold =
      (b !== null && isOn(attr(b[0], 'w:val'))) || (hl !== null && isOn(attr(hl[0], 'w:val')));
    let text = '';
    for (const t of all(r, /<w:t\b[^>]*>[^<]*<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>/g))
      text += t.startsWith('<w:t') ? decode(t.replace(/<[^>]+>/g, '')) : ' ';
    if (text) runs.push({ text, bold });
  }
  return runs;
}

export function readDocx(bytes: Uint8Array): Piece[] {
  const parts = unzipParts(bytes, (n) =>
    ['word/document.xml', 'word/styles.xml', 'word/numbering.xml'].includes(n),
  );
  const doc = utf8(parts['word/document.xml']);
  if (!doc) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  const styles = wordStyles(utf8(parts['word/styles.xml']));
  const numbering = wordNumbering(utf8(parts['word/numbering.xml']));
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(doc)?.[1] ?? doc;

  const pieces: Piece[] = [];
  let pending: { runs: Run[]; depth: number; ordered: boolean }[] = [];
  let lead: string | null = null;
  const flush = () => {
    if (pending.length) pieces.push(...listsFrom(pending, lead));
    pending = [];
  };
  for (const el of all(body, /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[^>]*\/>|<w:p\b[\s\S]*?<\/w:p>/g)) {
    if (pieces.length > MAX_BLOCKS) break;
    if (el.startsWith('<w:tbl')) {
      flush();
      lead = null;
      const rows = all(el, /<w:tr\b[\s\S]*?<\/w:tr>/g).map((tr) =>
        all(tr, /<w:tc\b[\s\S]*?<\/w:tc>/g).map((tc) =>
          all(tc, /<w:p\b[\s\S]*?<\/w:p>/g)
            .map((p) => textOf(wordRuns(p)))
            .join(' ')
            .trim(),
        ),
      );
      const [header, ...rest] = rows;
      if (header && rest.length) pieces.push({ kind: 'table', header, rows: rest });
      continue;
    }
    const pPr = /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(el)?.[0] ?? '';
    const style = styles.get(attr(/<w:pStyle\b[^>]*>/.exec(pPr)?.[0] ?? '', 'w:val') ?? '') ?? {
      heading: null,
      list: null,
      toc: false,
    };
    if (style.toc) continue;
    const runs = wordRuns(el);
    const text = textOf(runs);
    if (!text) continue;
    const ol = attr(/<w:outlineLvl\b[^>]*>/.exec(pPr)?.[0] ?? '', 'w:val');
    const heading = style.heading ?? (ol !== null && Number(ol) < 9 ? Number(ol) + 1 : null);
    if (heading !== null) {
      flush();
      lead = null;
      if (heading > 0) pieces.push({ kind: 'heading', rank: heading, text });
      continue; // the document Title (0) names the file, not a topic
    }
    const numPr = /<w:numPr>[\s\S]*?<\/w:numPr>/.exec(pPr)?.[0];
    if (numPr || style.list) {
      const numId = attr(/<w:numId\b[^>]*>/.exec(numPr ?? '')?.[0] ?? '', 'w:val');
      if (numId === '0') {
        // numbering switched off on this paragraph: plain text
      } else {
        const depth = Number(attr(/<w:ilvl\b[^>]*>/.exec(numPr ?? '')?.[0] ?? '', 'w:val') ?? 0);
        const ordered = numId
          ? (numbering.get(numId)?.get(depth) ?? false)
          : style.list === 'number';
        pending.push({ runs, depth, ordered });
        continue;
      }
    }
    flush();
    pieces.push({ kind: 'p', runs });
    lead = text;
  }
  flush();
  return normaliseRanks(pieces);
}

/** The biggest heading level used becomes 1 (topic), the next 2 (level); Heading 2 + 3 work too. */
export function normaliseRanks(pieces: Piece[]): Piece[] {
  const used = [...new Set(pieces.flatMap((p) => (p.kind === 'heading' ? [p.rank] : [])))].sort(
    (a, b) => a - b,
  );
  return pieces.map((p) => (p.kind === 'heading' ? { ...p, rank: used.indexOf(p.rank) + 1 } : p));
}

// ── PowerPoint ────────────────────────────────────────────────────────────

function slideParagraphs(sp: string) {
  return all(sp, /<a:p\b[^>]*?(?:\/>|>[\s\S]*?<\/a:p>)/g).map((p) => {
    const pPr = /<a:pPr\b[^>]*\/>|<a:pPr\b[\s\S]*?<\/a:pPr>/.exec(p)?.[0] ?? '';
    const runs: Run[] = [];
    for (const r of all(p, /<a:r>[\s\S]*?<\/a:r>|<a:fld\b[\s\S]*?<\/a:fld>|<a:br\b[^>]*\/>/g)) {
      if (r.startsWith('<a:br')) {
        runs.push({ text: ' ', bold: false });
        continue;
      }
      const rPr = /<a:rPr\b[^>]*>/.exec(r)?.[0] ?? '';
      const t = all(r, /<a:t>[^<]*<\/a:t>|<a:t\/>/g)
        .map((x) => decode(x.replace(/<[^>]+>/g, '')))
        .join('');
      if (t) runs.push({ text: t, bold: attr(rPr, 'b') === '1' || attr(rPr, 'b') === 'true' });
    }
    return {
      runs,
      depth: Number(attr(pPr.split('>')[0] ?? '', 'lvl') ?? 0),
      bullet: /<a:buAutoNum\b/.test(pPr)
        ? 'number'
        : /<a:buChar\b/.test(pPr)
          ? 'char'
          : /<a:buNone\b/.test(pPr)
            ? 'none'
            : 'default',
    };
  });
}

/**
 * A slide with a title and nothing else is a main heading (topic); every other slide's title is
 * a level, and its body text, lists and tables belong to that level.
 */
export function readPptx(bytes: Uint8Array): Piece[] {
  const parts = unzipParts(
    bytes,
    (n) =>
      n === 'ppt/presentation.xml' ||
      n === 'ppt/_rels/presentation.xml.rels' ||
      /^ppt\/slides\/slide\d+\.xml$/.test(n),
  );
  const pres = utf8(parts['ppt/presentation.xml']);
  const rels = utf8(parts['ppt/_rels/presentation.xml.rels']);
  if (!pres) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  const target = new Map<string, string>();
  for (const r of all(rels, /<Relationship\b[^>]*>/g)) {
    const id = attr(r, 'Id');
    const t = attr(r, 'Target');
    if (id && t) target.set(id, `ppt/${t.replace(/^\/?ppt\//, '').replace(/^\.\//, '')}`);
  }
  const order = all(pres, /<p:sldId\b[^>]*>/g)
    .map((s) => target.get(attr(s, 'r:id') ?? '') ?? '')
    .filter((p) => parts[p]);
  if (order.length > MAX_SLIDES) throw new AppError('PAYLOAD_TOO_LARGE');

  const pieces: Piece[] = [];
  order.forEach((path, i) => {
    const xml = utf8(parts[path]);
    let title = '';
    const content: Block[] = [];
    let pending: { runs: Run[]; depth: number; ordered: boolean }[] = [];
    let lead: string | null = null;
    const flush = () => {
      if (pending.length) content.push(...listsFrom(pending, lead));
      pending = [];
    };
    for (const sh of all(
      xml,
      /<p:sp\b[\s\S]*?<\/p:sp>|<p:graphicFrame\b[\s\S]*?<\/p:graphicFrame>/g,
    )) {
      if (sh.startsWith('<p:graphicFrame')) {
        flush();
        const rows = all(sh, /<a:tr\b[\s\S]*?<\/a:tr>/g).map((tr) =>
          all(tr, /<a:tc\b[\s\S]*?<\/a:tc>/g).map((tc) =>
            slideParagraphs(tc)
              .map((p) => textOf(p.runs))
              .join(' ')
              .trim(),
          ),
        );
        const [header, ...rest] = rows;
        if (header && rest.length) content.push({ kind: 'table', header, rows: rest });
        continue;
      }
      const ph = /<p:ph\b[^>]*>/.exec(sh)?.[0];
      const type = ph ? (attr(ph, 'type') ?? 'body') : null;
      if (type === 'title' || type === 'ctrTitle') {
        title = slideParagraphs(sh)
          .map((p) => textOf(p.runs))
          .filter(Boolean)
          .join(' ');
        continue;
      }
      if (type && ['subTitle', 'dt', 'ftr', 'sldNum', 'hdr'].includes(type)) continue;
      const body = type !== null; // body placeholders show bullets unless told not to
      for (const p of slideParagraphs(sh)) {
        const text = textOf(p.runs);
        if (!text) continue;
        const isItem =
          p.bullet === 'number' || p.bullet === 'char' || (body && p.bullet === 'default');
        if (isItem) pending.push({ runs: p.runs, depth: p.depth, ordered: p.bullet === 'number' });
        else {
          flush();
          content.push({ kind: 'p', runs: p.runs });
          lead = text;
        }
      }
      flush();
      lead = null;
    }
    flush();
    if (!content.length) {
      if (title) pieces.push({ kind: 'heading', rank: 1, text: title });
      return;
    }
    pieces.push({ kind: 'heading', rank: 2, text: title || `Slide ${i + 1}` });
    pieces.push(...content);
  });
  return pieces;
}
