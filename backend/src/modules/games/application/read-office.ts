import { inflateRawSync } from 'node:zlib';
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

/**
 * The wanted parts, unpacked. A part's size is counted as it unpacks, never taken from the
 * archive's own word for it: a forged size would otherwise let a tiny file unpack for minutes.
 */
export function unzipParts(bytes: Uint8Array, want: (name: string) => boolean) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  const parts: Record<string, Uint8Array> = {};
  let total = 0;
  try {
    // The central directory, found from its end record at the end of the file.
    let end = b.length - 22;
    const stop = Math.max(0, end - 0xffff);
    while (end >= stop && b.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < stop) throw new Error('not a zip');
    let p = b.readUInt32LE(end + 16);
    for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
      if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip');
      const method = b.readUInt16LE(p + 10);
      const packed = b.readUInt32LE(p + 20);
      const local = b.readUInt32LE(p + 42);
      const name = b.toString('latin1', p + 46, p + 46 + b.readUInt16LE(p + 28));
      p += 46 + b.readUInt16LE(p + 28) + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
      if (!want(name)) continue;
      const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const raw = b.subarray(from, from + packed);
      const room = Math.min(MAX_PART, MAX_TOTAL - total);
      if (room <= 0 || (method === 0 && raw.length > room)) throw new AppError('PAYLOAD_TOO_LARGE');
      if (method !== 0 && method !== 8) throw new Error('unknown compression');
      // maxOutputLength stops unpacking as soon as the part outgrows its room.
      const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: room });
      total += data.length;
      parts[name] = data;
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE')
      throw new AppError('PAYLOAD_TOO_LARGE');
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  return parts;
}

/**
 * Every `<tag ...>...</tag>` (or `<tag .../>`) of the given tags (`a|b`), in order, each ending at
 * the first closing tag after it, as the pattern `<tag\b[\s\S]*?</tag>` would find them. Found in
 * one pass: a tag left open does not make each later one read the rest of the file again.
 */
function elements(xml: string, tags: string): string[] {
  const out: string[] = [];
  const seen = new Map<string, number>(); // the first `what` at or after an earlier search
  const find = (what: string, from: number) => {
    const at = seen.get(what);
    if (at !== undefined && (at < 0 || at >= from)) return at;
    const found = xml.indexOf(what, from);
    seen.set(what, found);
    return found;
  };
  const open = new RegExp(`<(?:${tags})\\b`, 'g');
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    const gt = find('>', m.index);
    if (gt < 0) break;
    let end = gt + 1; // `<tag .../>`
    if (xml[gt - 1] !== '/') {
      const close = `</${m[0].slice(1)}>`;
      const at = find(close, gt);
      if (at < 0) continue;
      end = at + close.length;
    }
    open.lastIndex = end;
    out.push(xml.slice(m.index, end));
  }
  return out;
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
  for (const s of elements(xml, 'w:style')) {
    const id = attr(s, 'w:styleId');
    if (!id) continue;
    const name = (attr(/<w:name\b[^<>]*>/.exec(s)?.[0] ?? '', 'w:val') ?? id).toLowerCase();
    const based = attr(/<w:basedOn\b[^<>]*>/.exec(s)?.[0] ?? '', 'w:val');
    const ol = attr(/<w:outlineLvl\b[^<>]*>/.exec(s)?.[0] ?? '', 'w:val');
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
  for (const a of elements(xml, 'w:abstractNum')) {
    const lv = new Map<number, boolean>();
    for (const l of elements(a, 'w:lvl')) {
      const fmt = attr(/<w:numFmt\b[^<>]*>/.exec(l)?.[0] ?? '', 'w:val') ?? 'bullet';
      lv.set(Number(attr(l, 'w:ilvl') ?? 0), fmt !== 'bullet' && fmt !== 'none');
    }
    abstract.set(attr(a, 'w:abstractNumId') ?? '', lv);
  }
  const nums = new Map<string, Map<number, boolean>>();
  for (const n of elements(xml, 'w:num')) {
    const ab = attr(/<w:abstractNumId\b[^<>]*>/.exec(n)?.[0] ?? '', 'w:val') ?? '';
    nums.set(attr(n, 'w:numId') ?? '', abstract.get(ab) ?? new Map());
  }
  return nums;
}

function wordRuns(p: string): Run[] {
  const runs: Run[] = [];
  for (const r of elements(p, 'w:r')) {
    const pr = elements(r, 'w:rPr')[0] ?? '';
    const b = /<w:b(\s[^<>]*)?\/>/.exec(pr);
    const hl = /<w:highlight\b[^<>]*>/.exec(pr);
    const bold =
      (b !== null && isOn(attr(b[0], 'w:val'))) || (hl !== null && isOn(attr(hl[0], 'w:val')));
    let text = '';
    for (const t of all(r, /<w:t\b[^<>]*>[^<]*<\/w:t>|<w:tab\/>|<w:br\b[^<>]*\/>/g))
      text += t.startsWith('<w:t') ? decode(t.replace(/<[^<>]+>/g, '')) : ' ';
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
  const open = doc.indexOf('<w:body>');
  const close = doc.lastIndexOf('</w:body>');
  const body = open >= 0 && close > open ? doc.slice(open + 8, close) : doc;

  const pieces: Piece[] = [];
  let pending: { runs: Run[]; depth: number; ordered: boolean }[] = [];
  let lead: string | null = null;
  const flush = () => {
    if (pending.length) pieces.push(...listsFrom(pending, lead));
    pending = [];
  };
  for (const el of elements(body, 'w:tbl|w:p')) {
    if (pieces.length > MAX_BLOCKS) break;
    if (el.startsWith('<w:tbl')) {
      flush();
      lead = null;
      const rows = elements(el, 'w:tr').map((tr) =>
        elements(tr, 'w:tc').map((tc) =>
          elements(tc, 'w:p')
            .map((p) => textOf(wordRuns(p)))
            .join(' ')
            .trim(),
        ),
      );
      const [header, ...rest] = rows;
      if (header && rest.length) pieces.push({ kind: 'table', header, rows: rest });
      continue;
    }
    const pPr = elements(el, 'w:pPr')[0] ?? '';
    const style = styles.get(attr(/<w:pStyle\b[^<>]*>/.exec(pPr)?.[0] ?? '', 'w:val') ?? '') ?? {
      heading: null,
      list: null,
      toc: false,
    };
    if (style.toc) continue;
    const runs = wordRuns(el);
    const text = textOf(runs);
    if (!text) continue;
    const ol = attr(/<w:outlineLvl\b[^<>]*>/.exec(pPr)?.[0] ?? '', 'w:val');
    const heading = style.heading ?? (ol !== null && Number(ol) < 9 ? Number(ol) + 1 : null);
    if (heading !== null) {
      flush();
      lead = null;
      if (heading > 0) pieces.push({ kind: 'heading', rank: heading, text });
      continue; // the document Title (0) names the file, not a topic
    }
    const numPr = elements(pPr, 'w:numPr')[0];
    if (numPr || style.list) {
      const numId = attr(/<w:numId\b[^<>]*>/.exec(numPr ?? '')?.[0] ?? '', 'w:val');
      if (numId === '0') {
        // numbering switched off on this paragraph: plain text
      } else {
        const depth = Number(attr(/<w:ilvl\b[^<>]*>/.exec(numPr ?? '')?.[0] ?? '', 'w:val') ?? 0);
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
  return elements(sp, 'a:p').map((p) => {
    const pPr = elements(p, 'a:pPr')[0] ?? '';
    const runs: Run[] = [];
    for (const r of elements(p, 'a:r|a:fld|a:br')) {
      if (r.startsWith('<a:br')) {
        runs.push({ text: ' ', bold: false });
        continue;
      }
      const rPr = /<a:rPr\b[^<>]*>/.exec(r)?.[0] ?? '';
      const t = all(r, /<a:t>[^<]*<\/a:t>|<a:t\/>/g)
        .map((x) => decode(x.replace(/<[^<>]+>/g, '')))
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
  for (const r of all(rels, /<Relationship\b[^<>]*>/g)) {
    const id = attr(r, 'Id');
    const t = attr(r, 'Target');
    if (id && t) target.set(id, `ppt/${t.replace(/^\/?ppt\//, '').replace(/^\.\//, '')}`);
  }
  const order = all(pres, /<p:sldId\b[^<>]*>/g)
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
    for (const sh of elements(xml, 'p:sp|p:graphicFrame')) {
      if (sh.startsWith('<p:graphicFrame')) {
        flush();
        const rows = elements(sh, 'a:tr').map((tr) =>
          elements(tr, 'a:tc').map((tc) =>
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
      const ph = /<p:ph\b[^<>]*>/.exec(sh)?.[0];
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
