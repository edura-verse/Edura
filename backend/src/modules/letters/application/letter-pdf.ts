import { inflateSync } from 'node:zlib';
import PDFDocument from 'pdfkit';

/** The school's letterhead. */
export interface LetterSchool {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  brandColor: string | null;
  logo: Buffer | null;
}

/** One letter as printed; `issuedOn` and `serial` are already formatted. */
export interface LetterDoc {
  title: string;
  body: string;
  serial: string;
  issuedOn: string;
  revoked: boolean;
}

const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#c9d1d6';
const M = 56;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// PNG colour type -> channels, and the bit depths the PNG spec allows for it.
const COLOUR: Record<number, { channels: number; depths: number[] }> = {
  0: { channels: 1, depths: [1, 2, 4, 8, 16] },
  2: { channels: 3, depths: [8, 16] },
  3: { channels: 1, depths: [1, 2, 4, 8] },
  4: { channels: 2, depths: [8, 16] },
  6: { channels: 4, depths: [8, 16] },
};
// Adam7: [first column, first row, column step, row step] of each of the seven passes.
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

/** A PNG whose header is valid and whose pixel data unpacks to exactly the size the header promises. */
function pngReadable(b: Buffer): boolean {
  let ihdr: Buffer | null = null;
  const idat: Buffer[] = [];
  for (let at = 8; at + 12 <= b.length; ) {
    const len = b.readUInt32BE(at);
    const type = b.toString('latin1', at + 4, at + 8);
    const data = b.subarray(at + 8, at + 8 + len);
    if (data.length < len) return false;
    if (type === 'IHDR') ihdr = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  if (!ihdr || ihdr.length < 13 || !idat.length) return false;
  const [w, h, depth, interlace] = [
    ihdr.readUInt32BE(0),
    ihdr.readUInt32BE(4),
    ihdr.readUInt8(8),
    ihdr.readUInt8(12),
  ];
  const colour = COLOUR[ihdr.readUInt8(9)];
  // The depth is checked before it sizes anything: a made-up one could ask for gigabytes.
  // A logo is small, so the pixels are capped too.
  if (!colour?.depths.includes(depth) || interlace > 1 || !w || !h || w * h > 4_000_000)
    return false;
  // What the unpacked data must be: each row (of each Adam7 pass, when interlaced) is a filter
  // byte plus its pixels.
  let size = 0;
  for (const [x0, y0, dx, dy] of interlace ? ADAM7 : [[0, 0, 1, 1] as const]) {
    const [pw, ph] = [Math.ceil((w - x0) / dx), Math.ceil((h - y0) / dy)];
    if (pw > 0 && ph > 0) size += ph * (1 + Math.ceil((pw * colour.channels * depth) / 8));
  }
  try {
    return inflateSync(Buffer.concat(idat), { maxOutputLength: size }).length === size;
  } catch {
    return false;
  }
}

/**
 * The logo if pdfkit can print it, else null. pdfkit unpacks PNG pixels in the background and, when
 * that fails, neither finishes nor reports an error, so a broken PNG is found out here instead.
 * A JPEG is embedded as it is and pdfkit throws at once on a bad one, which the retry in
 * renderLetters covers.
 */
export function usableLogo(logo: Buffer | null): Buffer | null {
  if (!logo) return null;
  if (logo.subarray(0, 8).equals(PNG_SIGNATURE)) return pngReadable(logo) ? logo : null;
  return logo[0] === 0xff && logo[1] === 0xd8 ? logo : null;
}

const within = <T>(ms: number, p: Promise<T>) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('letter PDF timed out')), ms);
    p.then(resolve, reject).finally(() => clearTimeout(timer));
  });

/** A light-red diagonal REVOKED across the middle of the page the document is on. */
function stamp(doc: PDFKit.PDFDocument) {
  const [cx, cy] = [doc.page.width / 2, doc.page.height / 2];
  doc.save().rotate(-35, { origin: [cx, cy] });
  doc.fillColor('#d64545').opacity(0.2).font('Helvetica-Bold').fontSize(60);
  doc.text('REVOKED', 0, cy - 30, { width: doc.page.width, align: 'center', lineBreak: false });
  doc.restore();
}

function build(school: LetterSchool, letters: LetterDoc[]): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: M,
    autoFirstPage: false,
    bufferPages: true, // so a revoked letter can be stamped on every page it runs to
    info: {
      Title: letters.length === 1 ? (letters[0]?.title ?? 'Letter') : 'Letters',
      Producer: 'Edura',
      Creator: 'Edura',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const brand = /^#[0-9a-f]{6}$/i.test(school.brandColor ?? '')
    ? (school.brandColor as string)
    : '#1e4d3b';
  for (const l of letters) {
    const first = doc.bufferedPageRange().count;
    doc.addPage();
    const W = doc.page.width - 2 * M;
    let tx = M;
    if (school.logo) {
      doc.image(school.logo, M, M, { fit: [60, 60], valign: 'center' });
      tx = M + 72;
    }
    doc.fillColor(brand).font('Helvetica-Bold').fontSize(18);
    doc.text(school.name, tx, M + 4, { width: W - (tx - M), lineBreak: false, ellipsis: true });
    const contact = [school.address, school.phone, school.email].filter(Boolean).join('  ·  ');
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    doc.text(contact, tx, M + 30, { width: W - (tx - M), height: 24, ellipsis: true });
    const ruleY = M + 72;
    doc
      .moveTo(M, ruleY)
      .lineTo(M + W, ruleY)
      .lineWidth(0.8)
      .strokeColor(RULE)
      .stroke();

    doc.font('Helvetica').fontSize(10).fillColor(INK);
    doc.text(`Date: ${l.issuedOn}`, M, ruleY + 16, { width: W / 2, lineBreak: false });
    doc.text(`No: ${l.serial}`, M + W / 2, ruleY + 16, {
      width: W / 2,
      align: 'right',
      lineBreak: false,
    });
    doc.font('Helvetica-Bold').fontSize(16);
    doc.text(l.title, M, ruleY + 56, { width: W, align: 'center', underline: true });

    doc.font('Helvetica').fontSize(11.5).fillColor(INK);
    doc.moveDown(1.5);
    for (const p of l.body.split('\n\n')) {
      doc.text(p, M, doc.y, { width: W, align: 'justify', lineGap: 4 });
      doc.moveDown(0.8);
    }

    // Signature line at the foot of the page, or on a new page when the text runs that far.
    const footY = doc.page.height - M - 70;
    if (doc.y > footY - 20) doc.addPage();
    const sx = M + W - 160;
    doc
      .moveTo(sx, footY)
      .lineTo(sx + 160, footY)
      .lineWidth(0.8)
      .strokeColor(INK)
      .stroke();
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    doc.text('Principal / Head of Institution', sx, footY + 5, {
      width: 160,
      align: 'center',
      lineBreak: false,
    });

    if (l.revoked) {
      const { start, count } = doc.bufferedPageRange();
      for (let i = first; i < start + count; i++) {
        doc.switchToPage(i);
        stamp(doc);
      }
    }
  }
  doc.end();
  return done;
}

/**
 * A4 portrait, one page per letter: letterhead, date and serial, title, body, signature line.
 * Never hangs the caller: a render that has not finished in `timeoutMs` is dropped and, if a logo
 * was on it, tried once more without.
 */
export async function renderLetters(
  school: LetterSchool,
  letters: LetterDoc[],
  timeoutMs = 10_000,
): Promise<Buffer> {
  const logo = usableLogo(school.logo);
  try {
    return await within(timeoutMs, build({ ...school, logo }, letters));
  } catch (e) {
    if (!logo) throw e;
    return within(timeoutMs, build({ ...school, logo: null }, letters));
  }
}

export const renderLetter = (school: LetterSchool, l: LetterDoc) => renderLetters(school, [l]);
