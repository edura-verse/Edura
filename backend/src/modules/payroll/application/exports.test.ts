import { describe, expect, it } from 'vitest';
import { csvCell, csvFile, csvRow, rupees } from './exports.js';
import { validIban } from './iban.js';

describe('payroll exports', () => {
  it('neutralises spreadsheet formulas in every cell', () => {
    for (const v of ['=cmd|calc', '+1+1', '-2+3', '@SUM(A1)', '\tx'])
      expect(csvCell(v).replace(/^"/, '')).toMatch(/^'/);
    expect(csvCell('Ali Khan')).toBe('Ali Khan');
    expect(csvCell('Khan, Ali')).toBe('"Khan, Ali"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('a\r\nb')).toBe('"a\nb"');
    expect(csvCell(null)).toBe('');
    expect(csvRow(['=1', 2])).toBe("'=1,2");
  });
  it('writes paisa as rupees with two places', () => {
    expect(rupees(5_980_000)).toBe('59800.00');
    expect(rupees(5)).toBe('0.05');
    expect(csvFile(['A', 'B'], [[1, 'x']])).toBe('A,B\n1,x\n');
  });
  it('validates Pakistani IBANs including the check digits', () => {
    expect(validIban('PK36SCBL0000001123456702')).toBe(true);
    expect(validIban('PK36SCBL0000001123456703')).toBe(false); // one digit off
    expect(validIban('PK36SCBL000000112345670')).toBe(false); // too short
    expect(validIban('GB29NWBK60161331926819')).toBe(false); // not a Pakistani IBAN
  });
});
