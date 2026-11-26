import { strToU8, zipSync } from 'fflate';

/**
 * Small but real .docx and .pptx files for tests, written the way Word and PowerPoint write them
 * (styles by id, numbering definitions, placeholders), so the readers meet the real structure.
 */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Text with **bold** stretches, as Word runs. */
const wRuns = (text: string) =>
  text
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('**')
        ? `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${esc(part.slice(2, -2))}</w:t></w:r>`
        : `<w:r><w:t xml:space="preserve">${esc(part)}</w:t></w:r>`,
    )
    .join('');

export type DocLine =
  | { h1: string }
  | { h2: string }
  | { title: string }
  | { p: string }
  | { bullet: string; depth?: number }
  | { number: string }
  | { table: string[][] };

export function makeDocx(lines: DocLine[]): Uint8Array {
  const body = lines
    .map((l) => {
      if ('h1' in l) return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${wRuns(l.h1)}</w:p>`;
      if ('h2' in l) return `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>${wRuns(l.h2)}</w:p>`;
      if ('title' in l)
        return `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>${wRuns(l.title)}</w:p>`;
      if ('p' in l) return `<w:p>${wRuns(l.p)}</w:p>`;
      if ('bullet' in l)
        return `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${l.depth ?? 0}"/><w:numId w:val="1"/></w:numPr></w:pPr>${wRuns(l.bullet)}</w:p>`;
      if ('number' in l)
        return `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>${wRuns(l.number)}</w:p>`;
      return `<w:tbl><w:tblPr/>${l.table
        .map(
          (row) => `<w:tr>${row.map((c) => `<w:tc><w:p>${wRuns(c)}</w:p></w:tc>`).join('')}</w:tr>`,
        )
        .join('')}</w:tbl>`;
    })
    .join('');
  const style = (id: string, name: string) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/></w:style>`;
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="w"><w:body>${body}<w:sectPr/></w:body></w:document>`,
    ),
    'word/styles.xml': strToU8(
      `<w:styles>${style('Heading1', 'heading 1')}${style('Heading2', 'heading 2')}${style('Title', 'Title')}${style('ListParagraph', 'List Paragraph')}</w:styles>`,
    ),
    'word/numbering.xml': strToU8(
      '<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>',
    ),
  });
}

const aRuns = (text: string) =>
  text
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('**')
        ? `<a:r><a:rPr lang="en-US" b="1"/><a:t>${esc(part.slice(2, -2))}</a:t></a:r>`
        : `<a:r><a:rPr lang="en-US"/><a:t>${esc(part)}</a:t></a:r>`,
    )
    .join('');

export interface Slide {
  title?: string;
  bullets?: string[];
  /** A text box (not a placeholder): plain paragraphs. */
  text?: string[];
  table?: string[][];
}

export function makePptx(slides: Slide[]): Uint8Array {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types/>'),
  };
  const ids = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('');
  files['ppt/presentation.xml'] = strToU8(
    `<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst>${ids}</p:sldIdLst></p:presentation>`,
  );
  files['ppt/_rels/presentation.xml.rels'] = strToU8(
    `<Relationships>${slides
      .map(
        (_, i) => `<Relationship Id="rId${i + 2}" Type="slide" Target="slides/slide${i + 1}.xml"/>`,
      )
      .join('')}</Relationships>`,
  );
  slides.forEach((s, i) => {
    const shapes: string[] = [];
    if (s.title)
      shapes.push(
        `<p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p>${aRuns(s.title)}</a:p></p:txBody></p:sp>`,
      );
    if (s.bullets)
      shapes.push(
        `<p:sp><p:nvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:txBody>${s.bullets
          .map((b) => `<a:p>${aRuns(b)}</a:p>`)
          .join('')}</p:txBody></p:sp>`,
      );
    if (s.text)
      shapes.push(
        `<p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:txBody>${s.text.map((t) => `<a:p>${aRuns(t)}</a:p>`).join('')}</p:txBody></p:sp>`,
      );
    if (s.table)
      shapes.push(
        `<p:graphicFrame><a:graphic><a:graphicData><a:tbl>${s.table
          .map(
            (row) =>
              `<a:tr h="1">${row.map((c) => `<a:tc><a:txBody><a:p>${aRuns(c)}</a:p></a:txBody></a:tc>`).join('')}</a:tr>`,
          )
          .join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
      );
    files[`ppt/slides/slide${i + 1}.xml`] = strToU8(
      `<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>${shapes.join('')}</p:spTree></p:cSld></p:sld>`,
    );
  });
  return zipSync(files);
}
