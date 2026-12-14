import { describe, expect, it } from 'vitest';
import { csvCell, csvOf, xlsxOf } from './table-export.js';

describe('CSV export', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('a\r\nb')).toBe('"a\nb"');
  });

  it('defuses spreadsheet formulas but keeps numbers and phone numbers', () => {
    for (const evil of ['=1+1', '@SUM(A1)', '+cmd|x', '-cmd|x', '\tx', '=HYPERLINK("http://x")'])
      expect(csvCell(evil).replace(/^"/, '').startsWith("'"), evil).toBe(true);
    expect(csvCell('-5')).toBe('-5');
    expect(csvCell('+92 300 1234567')).toBe('+92 300 1234567');
    expect(csvCell(1234.5)).toBe('1234.5');
    expect(csvCell(null)).toBe('');
  });

  it('writes a header row, a BOM and CRLF line ends', () => {
    const out = csvOf(
      [{ header: 'Name', value: (r: { n: string }) => r.n }],
      [{ n: 'Ali' }, { n: '=x' }],
    );
    expect(out).toBe("﻿Name\r\nAli\r\n'=x\r\n");
  });

  it('builds a real xlsx (a zip)', () => {
    const buf = xlsxOf('Sheet', [{ header: 'A', value: (r: number) => r }], [1, 2]);
    expect(buf.subarray(0, 2).toString()).toBe('PK');
  });
});
