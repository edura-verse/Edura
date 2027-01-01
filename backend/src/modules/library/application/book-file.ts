import { AppError } from '../../../platform/errors/app-error.js';
import {
  matchColumns,
  parseCsv,
  parseXlsx,
  tableFromGrid,
} from '../../people/application/import-file.js';

export const BOOK_ROWS_MAX = 2000;
export const BOOK_FIELDS = ['isbn', 'title', 'author', 'publisher', 'category', 'copies'] as const;
export type BookField = (typeof BOOK_FIELDS)[number];

export interface BookFile {
  /** The file's own column names, so the person can say which column is what. */
  headers: string[];
  rows: string[][];
  /** Our best guess: field -> column position. */
  mapping: Partial<Record<BookField, number>>;
}

const invalid = (message: string) => new AppError('VALIDATION_FAILED', [{ path: 'file', message }]);

/** A catalogue as CSV or Excel. Nothing is saved: the rows come back to be checked. */
export function readBookFile(bytes: Uint8Array): BookFile {
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 5)) === '%PDF-')
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  // An .xlsx is a zip.
  const grid =
    bytes[0] === 0x50 && bytes[1] === 0x4b
      ? parseXlsx(bytes)
      : parseCsv(new TextDecoder().decode(bytes));
  // No row names two columns we know: take the first row as the names and let the person match them.
  const table =
    tableFromGrid(grid, 'books') ?? (grid[0] ? { headers: grid[0], rows: grid.slice(1) } : null);
  const data = (table?.rows ?? []).filter((r) => r.some((c) => c?.trim()));
  if (!table || !data.length) throw invalid('the file has no books under its column names');
  if (data.length > BOOK_ROWS_MAX)
    throw invalid(
      `the file has ${data.length} books. Import at most ${BOOK_ROWS_MAX} at a time: split the file`,
    );
  const width = Math.min(
    100,
    data.reduce((w, r) => Math.max(w, r.length), table.headers.length),
  );
  const cells = (r: string[]) => Array.from({ length: width }, (_, i) => (r[i] ?? '').trim());
  return {
    headers: cells(table.headers).map((h, i) => h || `Column ${i + 1}`),
    rows: data.map(cells),
    mapping: Object.fromEntries(matchColumns(table.headers, 'books')),
  };
}

/**
 * An ISBN as a school's spreadsheet holds it, or why it cannot be read. `value` keeps the hyphens
 * the school typed; `key` is what two spellings of one ISBN share.
 */
export function readIsbn(raw: string): { value: string; key: string } | { error: string } | null {
  let s = raw.trim().replace(/^isbn(-?1[03])?\s*:?\s*/i, '');
  if (!s) return null;
  const sci = /^(\d)(?:\.(\d+))?e\+?(\d+)$/i.exec(s);
  if (sci) {
    // Excel shows a long number as 9.78031E+12; the digits it dropped are gone.
    if (1 + (sci[2]?.length ?? 0) < Number(sci[3]) + 1)
      return {
        error: `the spreadsheet cut the ISBN short (${s}). Format the ISBN column as Text and save again`,
      };
    s = Number(s).toFixed(0);
  }
  let key = s.replace(/[\s-]/g, '').toUpperCase();
  // A spreadsheet drops the leading zero of a ten-digit ISBN stored as a number.
  if (/^\d{9}$/.test(key)) {
    key = `0${key}`;
    s = key;
  }
  if (!/^(\d{9}[\dX]|\d{13})$/.test(key)) return { error: `"${raw.trim()}" is not an ISBN` };
  const value = s.replace(/\s+/g, '').toUpperCase();
  return { value: /^[0-9X-]{10,17}$/.test(value) ? value : key, key };
}
