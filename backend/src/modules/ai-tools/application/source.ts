import { AppError } from '../../../platform/errors/app-error.js';
import { openPdf, pageText } from '../../../platform/pdf/open.js';
import { SOURCE_MAX_CHARS } from '../domain/kinds.js';

export interface Source {
  name: string;
  /** Pages in the file. */
  pages: number;
  /** The pages `text` was read from. */
  fromPage: number;
  toPage: number;
  text: string;
  /** The pages asked for did not all fit. */
  truncated: boolean;
}

/**
 * The text of a teacher's PDF, page by page from `from` to `to`, up to SOURCE_MAX_CHARS. Whole pages
 * only (unless the first one alone is too long), so the page numbers told back are exact. The file
 * itself is not kept and never goes to the model.
 */
export async function readSource(
  bytes: Uint8Array,
  name: string,
  range: { from?: number; to?: number },
): Promise<Source> {
  const doc = await openPdf(bytes);
  try {
    const pages = doc.numPages;
    const from = range.from ?? 1;
    const to = Math.min(range.to ?? pages, pages);
    if (from > to)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'fromPage', message: `choose pages between 1 and ${pages}` },
      ]);
    const read = { items: 0 };
    let text = '';
    let last = from - 1;
    let cut = false;
    for (let n = from; n <= to; n++) {
      const page = await doc.getPage(n);
      const items = await pageText(page, read);
      page.cleanup();
      const body = items
        .map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : ''))
        .join('')
        .replace(/[ \t]+/g, ' ')
        .trim();
      const next = text && body ? `${text}\n\n${body}` : text || body;
      if (next.length > SOURCE_MAX_CHARS) {
        cut = true;
        if (!text) {
          text = next.slice(0, SOURCE_MAX_CHARS).trim();
          last = n;
        }
        break;
      }
      text = next;
      last = n;
    }
    // A scanned page is a picture: there is nothing to read.
    if (!/\p{L}{2}/u.test(text)) throw new AppError('AI_PDF_NO_TEXT');
    return {
      name,
      pages,
      fromPage: from,
      toPage: last,
      text,
      truncated: cut || last < to,
    };
  } finally {
    await doc.loadingTask.destroy();
  }
}
