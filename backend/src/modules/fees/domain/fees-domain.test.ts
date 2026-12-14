import { describe, expect, it } from 'vitest';
import { agingBucket, allocate } from './allocation.js';
import { type Concession, reductionsFor, siblingBps } from './concessions.js';
import { pct, splitEvenly } from './money.js';
import {
  type Candidate,
  matchLines,
  parseAmountMinor,
  parseCsv,
  parseDate,
  readStatement,
  type StatementLine,
} from './statement.js';

describe('pct: basis points, half away from zero, once per line', () => {
  it.each([
    [10_000, 1250, 1250],
    [1, 5000, 1], // 0.5 paisa rounds up
    [-1, 5000, -1], // and away from zero for a negative amount
    [333, 3333, 111], // 110.9889
    [2999, 3333, 1000], // 999.5667
    [1, 4999, 0], // 0.4999
    [0, 5000, 0],
    [2_147_483_647, 10_000, 2_147_483_647], // the int4 ceiling, 100%
  ])('pct(%i, %i bps) = %i', (a, bps, want) => expect(pct(a, bps)).toBe(want));
  it('splits so the parts always add back up', () => {
    expect(splitEvenly(100_003, 3)).toEqual([33_335, 33_334, 33_334]);
    expect(splitEvenly(9, 3)).toEqual([3, 3, 3]);
    for (const [t, n] of [
      [1_000_001, 7],
      [5, 12],
    ] as const)
      expect(splitEvenly(t, n).reduce((a, b) => a + b, 0)).toBe(t);
  });
});

const c = (o: Partial<Concession> & { id: string }): Concession => ({
  kind: 'scholarship',
  bps: null,
  fixedMinor: null,
  feeHeadId: null,
  fromDate: '2026-01-01',
  toDate: null,
  reason: 'r',
  ...o,
});

describe('standing concessions on one voucher', () => {
  it('works each one on the voucher amount, never below zero, only inside its dates and head', () => {
    // Voucher PKR 10,000.00 = 1,000,000 paisa, head H1, due 2026-03-10.
    const rules = [
      c({ id: 'a', bps: 2500 }), // 25% of 1,000,000 = 250,000
      c({ id: 'b', fixedMinor: 800_000 }), // 800,000, but only 750,000 is left
      c({ id: 'c', bps: 1000 }), // nothing left: dropped
      c({ id: 'd', bps: 5000, feeHeadId: 'H2' }), // another head
      c({ id: 'e', bps: 5000, toDate: '2026-02-28' }), // ended before the due date
    ];
    const r = reductionsFor(1_000_000, 'H1', '2026-03-10', rules);
    expect(r.map((x) => [x.concessionId, x.amountMinor])).toEqual([
      ['a', -250_000],
      ['b', -750_000],
    ]);
    expect(r.reduce((n, x) => n + x.amountMinor, 0)).toBe(-1_000_000);
  });
  it('rounds each percentage line on its own', () => {
    // 333.33% is not a thing, but 33.33% of PKR 1,000.01 is: 100,001 x 3333 / 10000 = 33,330.3 -> 33,330
    const r = reductionsFor(100_001, null, '2026-03-10', [c({ id: 'a', bps: 3333 })]);
    expect(r[0]?.amountMinor).toBe(-33_330);
  });
});

describe('sibling position', () => {
  const rule = { enabled: true, secondBps: 1000, thirdBps: 2000, headId: null };
  const family = [
    { userId: 'k3', createdAt: '2026-03-01T00:00:00Z' },
    { userId: 'k1', createdAt: '2024-03-01T00:00:00Z' },
    { userId: 'k2', createdAt: '2025-03-01T00:00:00Z' },
    { userId: 'k4', createdAt: '2026-09-01T00:00:00Z' },
  ];
  it('gives nothing to the eldest, then second and third-and-later rates', () => {
    expect(siblingBps(rule, family, 'k1')).toBe(0);
    expect(siblingBps(rule, family, 'k2')).toBe(1000);
    expect(siblingBps(rule, family, 'k3')).toBe(2000);
    expect(siblingBps(rule, family, 'k4')).toBe(2000);
  });
  it('is off when the rule is off, and for an only child', () => {
    expect(siblingBps({ ...rule, enabled: false }, family, 'k2')).toBe(0);
    expect(siblingBps(rule, [{ userId: 'x', createdAt: '2026-01-01T00:00:00Z' }], 'x')).toBe(0);
  });
});

describe('allocation of one payment over open vouchers', () => {
  const open = [
    { id: 'late', dueOn: '2026-03-10', voucherNo: 100_003, balanceMinor: 400_000 },
    { id: 'old', dueOn: '2026-01-10', voucherNo: 100_001, balanceMinor: 300_000 },
    { id: 'same-day-b', dueOn: '2026-02-10', voucherNo: 100_005, balanceMinor: 500_000 },
    { id: 'same-day-a', dueOn: '2026-02-10', voucherNo: 100_002, balanceMinor: 200_000 },
    { id: 'paid', dueOn: '2025-12-10', voucherNo: 99_999, balanceMinor: 0 },
  ];
  it('pays the oldest due date first, then the lowest number, and stops when the money does', () => {
    expect(allocate(650_000, open)).toEqual([
      { voucherId: 'old', amountMinor: 300_000 },
      { voucherId: 'same-day-a', amountMinor: 200_000 },
      { voucherId: 'same-day-b', amountMinor: 150_000 },
    ]);
  });
  it('takes exactly what is owed, and refuses an excess', () => {
    expect(allocate(1_400_000, open)?.length).toBe(4);
    expect(allocate(1_400_001, open)).toBeNull();
  });
});

describe('aging buckets', () => {
  it.each([
    [1, '0-30'],
    [30, '0-30'],
    [31, '31-60'],
    [60, '31-60'],
    [61, '61-90'],
    [90, '61-90'],
    [91, '90+'],
  ])('%i days overdue is %s', (d, b) => expect(agingBucket(d)).toBe(b));
});

describe('bank statement reading', () => {
  it('reads quotes, semicolons, a BOM and CRLF', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', '2'],
    ]);
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
  it('turns amounts into paisa without floats and refuses nonsense', () => {
    expect(parseAmountMinor('1,234.50')).toBe(123_450);
    expect(parseAmountMinor('PKR 3000')).toBe(300_000);
    expect(parseAmountMinor('0.1')).toBe(10);
    expect(parseAmountMinor('-500')).toBe(-50_000);
    expect(parseAmountMinor('12.345')).toBeNull();
    expect(parseAmountMinor('=1+1')).toBeNull();
  });
  it('reads dates in the chosen format and refuses impossible days', () => {
    expect(parseDate('05/03/2026', 'DD/MM/YYYY')).toBe('2026-03-05');
    expect(parseDate('05/03/2026', 'MM/DD/YYYY')).toBe('2026-05-03');
    expect(parseDate('2028-02-29', 'YYYY-MM-DD')).toBe('2028-02-29');
    expect(parseDate('2026-02-29', 'YYYY-MM-DD')).toBeNull();
    expect(parseDate('31/04/2026', 'DD/MM/YYYY')).toBeNull();
  });
  const map = {
    dateFormat: 'YYYY-MM-DD',
    date: 'Date',
    description: 'Narration',
    credit: 'Credit',
  } as const;
  it('keeps credits, skips debits and blanks, and reports bad rows with their line', () => {
    const rows = parseCsv(
      'Date,Narration,Debit,Credit\n2026-03-01,IBFT 100001,,3000\n2026-03-02,ATM,500,\n2026-03-03,oops,,abc\n2026-13-01,x,,10',
    );
    const r = readStatement(rows, map);
    expect(r.lines).toEqual([
      {
        lineNo: 2,
        postedOn: '2026-03-01',
        description: 'IBFT 100001',
        reference: null,
        creditMinor: 300_000,
      },
    ]);
    expect(r.skipped).toBe(1);
    expect(r.errors.map((e) => e.line)).toEqual([4, 5]);
  });
  it('says which column is missing', () => {
    const r = readStatement(parseCsv('Date,Narration\n2026-03-01,x'), map);
    expect(r.errors[0]?.message).toContain('credit column "Credit"');
  });
});

describe('matching statement lines to payments', () => {
  const pay = (
    paymentId: string,
    voucherNo: number,
    amountMinor: number,
    receivedOn: string,
  ): Candidate => ({
    paymentId,
    voucherNo,
    amountMinor,
    receivedOn,
  });
  const line = (
    lineNo: number,
    postedOn: string,
    description: string,
    creditMinor: number,
  ): StatementLine => ({
    lineNo,
    postedOn,
    description,
    reference: null,
    creditMinor,
  });
  const payments = [
    pay('p1', 100_001, 300_000, '2026-03-01'),
    pay('p2', 100_002, 500_000, '2026-03-02'),
    pay('p3', 100_003, 500_000, '2026-03-03'),
    pay('p4', 100_004, 250_000, '2026-03-10'),
  ];
  it('matches by voucher number first, then by amount within two days', () => {
    const r = matchLines(
      [
        line(2, '2026-03-05', 'IBFT fee voucher 100001', 300_000), // voucher number, date is far off: still matched
        line(3, '2026-03-12', 'Cash deposit', 250_000), // amount + 2 days
        line(4, '2026-03-14', 'Cash deposit', 250_000), // 4 days away
        line(5, '2026-03-02', 'IBFT 100002', 500_000), // number wins over the other equal amount
        line(6, '2026-03-02', 'IBFT 100001', 999), // number found but amount differs, nothing close either
      ],
      payments,
    );
    expect(r.map((x) => [x.status, x.paymentId, x.matchedBy])).toEqual([
      ['suggested', 'p1', 'voucher_no'],
      ['suggested', 'p4', 'amount_date'],
      ['unmatched', null, null],
      ['suggested', 'p2', 'voucher_no'],
      ['unmatched', null, null],
    ]);
  });
  it('calls a line ambiguous when several payments fit, and both lines that want the same payment', () => {
    const r = matchLines(
      [
        line(2, '2026-03-03', 'Online transfer', 500_000),
        line(3, '2026-03-10', 'transfer', 250_000),
        line(4, '2026-03-10', 'transfer', 250_000),
      ],
      payments,
    );
    expect(r[0]).toMatchObject({ status: 'ambiguous', candidates: ['p2', 'p3'] });
    expect(r[1]?.status).toBe('ambiguous');
    expect(r[2]?.status).toBe('ambiguous');
  });
});
