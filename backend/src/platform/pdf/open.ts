import { createInflate } from 'node:zlib';
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { AppError } from '../errors/app-error.js';

export const MAX_PAGES = 300;
/**
 * The most a PDF's packed (Flate) streams, images apart, may unpack to together. A few kilobytes
 * of upload can unpack to gigabytes, and pdf.js spends time and memory on every operator it reads
 * (about half a second per megabyte of tiny ones), all on the event loop every school shares.
 */
export const MAX_UNPACKED = 16 * 1024 * 1024;
/** Text pieces read from one file at most: each costs far more memory than the bytes drawing it. */
export const MAX_TEXT_ITEMS = 50_000;

const WS = String.raw`(?:[\s\0]|%[^\r\n]*)*`; // PDF white space, comments included
const END = String.raw`(?![^\s\0/[\]<>(){}%])`; // a name ends here
// pdf.js unpacks these too, but they are not measured here: a file using them is refused.
const UNMEASURED = new RegExp(
  `/(?:Encrypt|LZWDecode|LZW|RunLengthDecode|RL|BrotliDecode|ASCII85Decode|A85|ASCIIHexDecode|AHx)${END}`,
);
// A stream's filters given as a list, or by reference.
const FILTERS = new RegExp(
  String.raw`/F(?:ilter)?${END}${WS}(\[(?:[^\]%]|%[^\r\n]*)*\]|\d+${WS}\d+${WS}R)`,
  'g',
);
const NAME = /\/[^\s\0/[\]<>(){}%]+/g;
const FLATE = /^\/(?:Fl|FlateDecode)$/;
const IMAGE = new RegExp(`/Subtype${WS}/Image${END}`);
const CODEC = new RegExp(`/(?:DCTDecode|DCT|JPXDecode|JPX|JBIG2Decode|CCITTFaxDecode|CCF)${END}`);
/** Names as pdf.js reads them: `/Flate#44ecode` is `/FlateDecode`. */
const names = (s: string) =>
  s.replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));
// As pdf.js reads it: a stream's data starts after the end of the line holding the keyword.
const STREAM = /(?<!end)stream[^\r\n]*(?:\r\n|\r|\n)/g;

/** Throws unless every stream the dictionaries in `text` describe can be measured. */
function measurable(text: string) {
  if (UNMEASURED.test(text)) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  for (const [, value = ''] of text.matchAll(FILTERS)) {
    const list = value.startsWith('[') ? (value.match(NAME) ?? []) : [];
    const rest = value
      .slice(1, -1)
      .replace(NAME, '')
      .replace(/%[^\r\n]*/g, '');
    // By reference, or Flate after another filter (or twice): the packed bytes are not at the start.
    if (!list.length || /\S/.test(rest) || list.some((n, i) => i > 0 && FLATE.test(n)))
      throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
}

/** What the zlib stream at the start of `data` unpacks to, or null past `limit` bytes. */
function inflate(data: Uint8Array, limit: number): Promise<Buffer | null> {
  return new Promise((done) => {
    const z = createInflate();
    const out: Buffer[] = [];
    let size = 0;
    const finish = () => done(Buffer.concat(out));
    z.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= limit) out.push(c);
      else {
        z.destroy();
        done(null);
      }
    });
    // A broken stream counts as far as it got: pdf.js keeps what it unpacked before the error.
    z.on('end', finish).on('error', finish);
    z.end(data);
  });
}

/**
 * The file as pdf.js may read it. Images are switched off (their `stream` keyword blanked, so
 * nothing can read them as text either); every other packed stream is unpacked here, in zlib's
 * threads, to count what pdf.js would unpack, and searched for more streams (pdf.js reads streams
 * kept inside object streams too).
 */
async function bounded(bytes: Uint8Array): Promise<Uint8Array> {
  const file = new Uint8Array(bytes);
  let budget = MAX_UNPACKED;
  const scan = async (data: Uint8Array, top: boolean) => {
    const text = Buffer.from(data.buffer, data.byteOffset, data.length).toString('latin1');
    const found = [...text.matchAll(STREAM)].map((m) => ({
      keyword: m.index ?? 0,
      at: (m.index ?? 0) + m[0].length,
    }));
    if (top || found.length) {
      // Only the dictionaries: packed data is random bytes that would now and then look like a name.
      let dicts = '';
      let from = 0;
      for (const { at } of found) {
        if (at < from) continue;
        dicts += text.slice(from, at);
        const end = text.indexOf('endstream', at);
        from = end < 0 ? text.length : end;
      }
      measurable(names(dicts + text.slice(from)));
    }
    for (const { keyword, at } of found) {
      const head = Math.max(
        text.lastIndexOf('obj', keyword),
        text.lastIndexOf('endstream', keyword),
      );
      const dict = names(text.slice(Math.max(head, 0), keyword));
      if (top && IMAGE.test(dict)) {
        file.fill(0x20, keyword, keyword + 6);
        continue;
      }
      // An image format on something that is not an image: pdf.js would unpack it as one.
      if (CODEC.test(dict)) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
      if (((data[at] ?? 0) & 0x0f) !== 8) continue; // not zlib: nothing to unpack
      const inner = await inflate(data.subarray(at), budget);
      if (!inner) throw new AppError('PAYLOAD_TOO_LARGE');
      budget -= inner.length;
      if (inner.length) await scan(inner, false);
    }
  };
  await scan(file, true);
  return file;
}

/** Opens an uploaded PDF for reading its text only: no font loading, no network, no scripts. */
export async function openPdf(bytes: Uint8Array) {
  const data = await bounded(bytes);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc: Awaited<ReturnType<typeof getDocument>['promise']>;
  try {
    doc = await getDocument({
      data,
      useWorkerFetch: false,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      isOffscreenCanvasSupported: false,
      // pdfjs 6+ only passes a font's real name (e.g. "Arial-Bold") with this on; readers use it
      // to tell bold from regular. Data only: it does not load fonts or run scripts.
      fontExtraProperties: true,
      maxImageSize: 0, // only text is read, so no image is ever unpacked
      stopAtErrors: false,
      verbosity: 0,
    }).promise;
  } catch {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  if (doc.numPages > MAX_PAGES) {
    await doc.loadingTask.destroy();
    throw new AppError('PAYLOAD_TOO_LARGE');
  }
  return doc;
}

/** A page's text pieces; `read` counts the pieces already read from the same file. */
export async function pageText(page: PDFPageProxy, read: { items: number }) {
  const items: Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items'] = [];
  const reader = page.streamTextContent().getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    read.items += r.value.items.length;
    if (read.items > MAX_TEXT_ITEMS) {
      await reader.cancel(new Error('too much text'));
      throw new AppError('PAYLOAD_TOO_LARGE');
    }
    items.push(...r.value.items);
  }
  return items;
}
