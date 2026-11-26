/**
 * Writes a small text-only PDF for tests: each line is [text, size, bold?]. Standard Type 1 fonts,
 * so no font files are needed. One page per `pages` entry, lines placed top to bottom.
 */
export type PdfLine = [text: string, size: number, bold?: boolean];

export function makePdf(pages: PdfLine[][]): Uint8Array {
  return pdfOf(
    pages.map((lines) => {
      let y = 800;
      return lines.map(([text, size, bold]) => {
        y -= size * 1.6;
        return { text, size, bold, x: 50, y };
      });
    }),
  );
}

/** Text placed anywhere on the page (x from the left, y from the bottom), e.g. the cells of a table. */
export interface PdfText {
  text: string;
  x: number;
  y: number;
  size?: number;
  bold?: boolean;
}

export function pdfOf(pages: PdfText[][]): Uint8Array {
  const objs: string[] = [];
  const add = (s: string) => objs.push(s) && objs.length;
  const catalog = add('');
  const pagesObj = add('');
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const kids: number[] = [];
  for (const texts of pages) {
    const ops = texts
      .map(({ text, size = 10, bold: b, x, y }) => {
        const esc = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
        return `BT /${b ? 'F2' : 'F1'} ${size} Tf ${x} ${y.toFixed(1)} Td (${esc}) Tj ET`;
      })
      .join('\n');
    const content = add(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Contents ${content} 0 R /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> >>`,
      ),
    );
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
