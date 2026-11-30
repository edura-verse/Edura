import { strToU8, zipSync, zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readCourseFile } from '../src/modules/games/application/read.js';
import { readImportFile } from '../src/modules/people/application/import-file.js';
import { openPdf, pageText } from '../src/platform/pdf/open.js';

// Audit finding games-people-document-parsers-unbounded-synchronous-expansion-on-shared-api-process:
// a small upload must not make the one API process every school shares unpack or scan for
// seconds. Payloads are the auditors' (agents/v-14, agents/p5-14b); time limits are loose for CI.

/** A PDF from its objects (numbered from 1: catalog, pages, page, ...). */
function pdf(objs: { dict: string; data?: Buffer }[]): Uint8Array {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  let len = parts[0]?.length ?? 0;
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(len);
    const body = o.data
      ? [
          Buffer.from(`${i + 1} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n`),
          o.data,
          Buffer.from('\nendstream\nendobj\n'),
        ]
      : [Buffer.from(`${i + 1} 0 obj\n<< ${o.dict} >>\nendobj\n`)];
    for (const b of body) len += b.length;
    parts.push(...body);
  });
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) xref += `${String(o).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return new Uint8Array(Buffer.concat(parts));
}
const FONT = '/Font << /F1 5 0 R >>';
/** One page whose content stream is `content` (packed with Flate unless `filter` says otherwise). */
const onePage = (content: Buffer, filter = '/Filter /FlateDecode', more: string[] = []) =>
  pdf([
    { dict: '/Type /Catalog /Pages 2 0 R' },
    { dict: '/Type /Pages /Kids [3 0 R] /Count 1' },
    {
      dict: `/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << ${FONT} ${more.join(' ')} >>`,
    },
    { dict: filter, data: filter ? Buffer.from(zlibSync(content)) : content },
    { dict: '/Type /Font /Subtype /Type1 /BaseFont /Helvetica' },
  ]);
const LESSON = Buffer.from('BT /F1 12 Tf 50 700 Td (Hello world from a lesson) Tj ET\n');
/** v-14 bombPdf: a lesson line, then `mb` MiB of spaces, packed to a few kilobytes. */
const bomb = (mb: number) => onePage(Buffer.concat([LESSON, Buffer.alloc(mb * 2 ** 20, 0x20)]));

async function timed(fn: () => Promise<unknown>) {
  const t = performance.now();
  const code = await fn().then(
    () => 'ok',
    (e) => String((e as { code?: string }).code ?? e),
  );
  return { code, ms: performance.now() - t };
}

describe('PDF: what unpacks is bounded, not only the upload', () => {
  it('a small PDF that unpacks to 64 MB is refused at once, on both upload routes', async () => {
    const file = bomb(64);
    expect(file.length).toBeLessThan(200_000);
    for (const read of [
      () => readCourseFile(file, 'lesson.pdf'),
      () => readImportFile(file, 'students'),
    ]) {
      const r = await timed(read);
      expect(r.code).toBe('PAYLOAD_TOO_LARGE');
      expect(r.ms).toBeLessThan(2000); // before: ~5 s and +350 MB per upload
    }
  });

  it('a filter chain that cannot be measured is refused', async () => {
    const chained = onePage(LESSON, '/Filter [/ASCII85Decode /FlateDecode]');
    expect((await timed(() => readImportFile(chained, 'students'))).code).toBe(
      'UNSUPPORTED_MEDIA_TYPE',
    );
  });

  it('a page of tens of thousands of tiny text pieces is refused', async () => {
    const pieces = onePage(
      Buffer.from(`BT /F1 12 Tf ${'1 0 0 1 9 9 Tm (ab) Tj '.repeat(60_000)}ET`),
    );
    expect((await timed(() => readImportFile(pieces, 'students'))).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('a big picture neither counts against the limit nor stops the text being read', async () => {
    const picture = Buffer.from(zlibSync(Buffer.alloc(16 * 2 ** 20, 0x80)));
    const file = pdf([
      { dict: '/Type /Catalog /Pages 2 0 R' },
      { dict: '/Type /Pages /Kids [3 0 R] /Count 1' },
      {
        dict: `/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << ${FONT} /XObject << /Im1 6 0 R >> >>`,
      },
      {
        dict: '/Filter /FlateDecode',
        data: Buffer.from(
          zlibSync(
            Buffer.from('q 100 0 0 100 0 0 cm /Im1 Do Q BT /F1 12 Tf 50 700 Td (Leaf) Tj ET'),
          ),
        ),
      },
      { dict: '/Type /Font /Subtype /Type1 /BaseFont /Helvetica' },
      {
        dict: '/Type /XObject /Subtype /Image /Width 4096 /Height 4096 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode',
        data: picture,
      },
    ]);
    const doc = await openPdf(file);
    const page = await doc.getPage(1);
    const items = await pageText(page, { items: 0 });
    await page.getOperatorList();
    await doc.loadingTask.destroy();
    expect(items.some((i) => 'str' in i && i.str === 'Leaf')).toBe(true);
  });
});

describe('Word and PowerPoint: zip sizes are measured, scanning is linear', () => {
  it('a part that unpacks past the limit is refused, whatever size the zip claims', async () => {
    const zip = Buffer.from(
      zipSync({ 'word/document.xml': new Uint8Array(40 * 2 ** 20).fill(65) }),
    );
    for (let i = 0; i < zip.length - 4; i++) {
      const sig = zip.readUInt32LE(i);
      if (sig === 0x04034b50) zip.writeUInt32LE(100, i + 22); // local header: "100 bytes"
      if (sig === 0x02014b50) zip.writeUInt32LE(100, i + 24); // central directory: "100 bytes"
    }
    const r = await timed(() => readCourseFile(new Uint8Array(zip), 'lesson.docx'));
    expect(r.code).toBe('PAYLOAD_TOO_LARGE');
    expect(r.ms).toBeLessThan(1000);
  });

  it('thousands of unclosed paragraph tags take milliseconds, not seconds', async () => {
    // v-14: 1000/2000/4000/8000 took 22/99/201/623 ms before, growing with the square.
    const docx = zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': strToU8(
        `<w:document><w:body>${'<w:p '.repeat(40_000)}</w:body></w:document>`,
      ),
    });
    const r = await timed(() => readCourseFile(docx, 'lesson.docx'));
    expect(r.code).toBe('GAMES_NO_TEXT');
    expect(r.ms).toBeLessThan(1000);
  });
});

describe('CSV: one very long cell is not a column name', () => {
  it('a line of 16,000 repeated words is read in milliseconds', async () => {
    // v-14: 11.4 s before (p5-14b: tenant B's request waited 6.2 s behind it).
    const csv = new TextEncoder().encode(`${'parent '.repeat(16_000)}\n`);
    const r = await timed(() => readImportFile(csv, 'students'));
    expect(r.code).toBe('ok');
    expect(r.ms).toBeLessThan(1000);
  });
});
