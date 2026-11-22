import { describe, expect, it } from 'vitest';
import { parseCsv } from '../lib/csv';

describe('parseCsv', () => {
  it('reads plain rows and ignores blank lines', () => {
    expect(parseCsv('a,b,c\n1,2,3\n\n4,5,6\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
      ['4', '5', '6'],
    ]);
  });
  it('handles quotes: commas, line breaks and doubled quotes inside a field', () => {
    expect(parseCsv('name,note\n"Khan, Amna","She said ""hi""\nthen left"\n')).toEqual([
      ['name', 'note'],
      ['Khan, Amna', 'She said "hi"\nthen left'],
    ]);
  });
  it('accepts Windows line endings, a byte-order mark and a missing final newline', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });
  it('keeps empty fields, including at the end of a row', () => {
    expect(parseCsv('a,,c\n,,\nx,y,')).toEqual([
      ['a', '', 'c'],
      ['x', 'y', ''],
    ]);
  });
  it('keeps Urdu and other Unicode text intact', () => {
    expect(parseCsv('name\nعائشہ خان')).toEqual([['name'], ['عائشہ خان']]);
  });
  it('returns nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n')).toEqual([]);
  });
});
