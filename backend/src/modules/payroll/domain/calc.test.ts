import { describe, expect, it } from 'vitest';
import {
  adjustmentNet,
  type ComponentDef,
  calculateSlip,
  type PeriodInput,
  type StaffComponent,
  type StaffInput,
  slabTax,
  totals,
} from './calc.js';
import { buildSchedule } from './loans.js';
import { divRound, pct, pkr } from './money.js';
import { addMonths, daysInMonth, lastDay } from './period.js';

/**
 * The hand-worked fixture: 12 staff, December 2026, day divisor 30. Every expected figure below was
 * worked out on paper (the arithmetic is in the comment above each person), in paisa.
 *
 * THE TAX SLABS ARE TEST DATA, NOT REAL RATES (Edura never assumes a rate): annual basis,
 *   from PKR 0: 0%   from PKR 600,000: 5%   from PKR 1,200,000: PKR 30,000 + 15%   from PKR 2,400,000: PKR 210,000 + 25%
 */
const R = (n: number) => n * 100; // rupees -> paisa
const comp = (
  id: string,
  name: string,
  kind: 'earning' | 'deduction',
  calc: ComponentDef['calc'],
  position: number,
  o: Partial<ComponentDef> = {},
): ComponentDef => ({
  id,
  name,
  kind,
  calc,
  position,
  amountMinor: null,
  bps: null,
  graceUnits: 0,
  taxable: false,
  ...o,
});
const HRA = comp('hra', 'House allowance', 'earning', 'bps_basic', 1, { bps: 4000, taxable: true });
const MED = comp('med', 'Medical allowance', 'earning', 'fixed', 2, { amountMinor: R(3000) });
const TRN = comp('trn', 'Transport allowance', 'earning', 'fixed', 3, {
  amountMinor: R(2000),
  taxable: true,
});
const ABS = comp('abs', 'Absence', 'deduction', 'per_absent_day', 10);
const UNP = comp('unp', 'Unpaid leave', 'deduction', 'per_unpaid_leave_day', 11);
const LATE = comp('late', 'Late marks', 'deduction', 'per_late_mark', 12, {
  amountMinor: R(100),
  graceUnits: 2,
});
const PF = comp('pf', 'Provident fund', 'deduction', 'bps_basic', 13, { bps: 1000 });
const WEL = comp('wel', 'Staff welfare', 'deduction', 'bps_gross', 14, { bps: 100 });
const TAX = comp('tax', 'Income tax', 'deduction', 'tax_table', 15);
const LOAN = comp('loan', 'Loan installment', 'deduction', 'loan_installment', 16);
const STRUCTURE: StaffComponent[] = [HRA, MED, TRN, ABS, UNP, LATE, PF, WEL, TAX, LOAN];

const TEST_SLABS = {
  id: 'tt',
  name: 'Test slabs',
  basis: 'annual' as const,
  slabs: [
    { fromMinor: 0, fixedMinor: 0, bps: 0 },
    { fromMinor: R(600_000), fixedMinor: 0, bps: 500 },
    { fromMinor: R(1_200_000), fixedMinor: R(30_000), bps: 1500 },
    { fromMinor: R(2_400_000), fixedMinor: R(210_000), bps: 2500 },
  ],
};
const PERIOD: PeriodInput = { daysInMonth: 31, dayDivisor: 30, taxTable: TEST_SLABS };

const staff = (userId: string, basic: number, o: Partial<StaffInput> = {}): StaffInput => ({
  userId,
  basicMinor: R(basic),
  components: STRUCTURE,
  absentDays: 0,
  lateMarks: 0,
  unpaidLeaveDays: 0,
  loans: [],
  ...o,
});
const withOverride = (id: string, o: Partial<StaffComponent>) =>
  STRUCTURE.map((c) => (c.id === id ? { ...c, ...o } : c));

interface Expect {
  gross: number;
  deductions: number;
  net: number;
  tax: number;
  lines: Record<string, number>;
}
const FIXTURE: { who: string; input: StaffInput; expect: Expect }[] = [
  {
    // S1 teacher, no events. Earnings 50,000 + 20,000 (40%) + 3,000 + 2,000 = 75,000.
    // PF 10% of basic 5,000; welfare 1% of 75,000 = 750. Taxable 50,000+20,000+2,000 = 72,000 x 12 = 864,000;
    // slab 5%: (864,000 - 600,000) x 5% = 13,200 a year / 12 = 1,100. Net 75,000 - 6,850 = 68,150.
    who: 'S1 plain',
    input: staff('s1', 50_000),
    expect: {
      gross: R(75_000),
      deductions: R(6_850),
      net: R(68_150),
      tax: R(1_100),
      lines: { 'Provident fund': R(5_000), 'Staff welfare': R(750), 'Income tax': R(1_100) },
    },
  },
  {
    // S2 three unpaid leave days. Transport set to 3,360 for this person: gross 30,000+12,000+3,000+3,360 = 48,360.
    // Day rate 48,360 / 30 = 1,612 exactly; 3 x 1,612 = 4,836. PF 3,000; welfare 1% = 483.60.
    // Taxable 45,360 - 4,836 = 40,524 x 12 = 486,288 < 600,000: no tax. Net 48,360 - 8,319.60 = 40,040.40.
    who: 'S2 unpaid leave',
    input: staff('s2', 30_000, {
      components: withOverride('trn', { overrideAmountMinor: R(3_360) }),
      unpaidLeaveDays: 3,
    }),
    expect: {
      gross: R(48_360),
      deductions: 831_960,
      net: 4_004_040,
      tax: 0,
      lines: { 'Unpaid leave': R(4_836), 'Provident fund': R(3_000), 'Staff welfare': 48_360 },
    },
  },
  {
    // S3 two absent days, four late marks (2 free), a loan installment of 5,000.
    // Gross 40,000+16,000+3,000+2,000 = 61,000; day rate 61,000/30 = 2,033.333 -> PKR 2,033.33 (203,333 paisa).
    // Absence 2 x 203,333 = 406,666. Late (4-2) x 100 = 200. PF 4,000. Welfare 610.
    // Taxable 58,000 - 4,066.66 = 53,933.34 x 12 = 647,200.08; 5% of 47,200.08 = 2,360.004 -> 2,360.00 a year;
    // / 12 = 196.666 -> 196.67. Deductions 406,666+20,000+400,000+61,000+19,667+500,000 = 1,407,333.
    who: 'S3 absent + late + loan',
    input: staff('s3', 40_000, {
      absentDays: 2,
      lateMarks: 4,
      loans: [
        {
          installmentId: 'i3',
          loanId: 'l3',
          label: 'Salary advance',
          seq: 3,
          of: 10,
          amountMinor: R(5_000),
        },
      ],
    }),
    expect: {
      gross: R(61_000),
      deductions: 1_407_333,
      net: 4_692_667,
      tax: 19_667,
      lines: {
        Absence: 406_666,
        'Late marks': R(200),
        'Provident fund': R(4_000),
        'Staff welfare': R(610),
        'Income tax': 19_667,
        'Salary advance': R(5_000),
      },
    },
  },
  {
    // S4 high earner. Transport 20,000: gross 200,000+80,000+3,000+20,000 = 303,000. PF 20,000; welfare 3,030.
    // Taxable 300,000 x 12 = 3,600,000; 210,000 + 25% of 1,200,000 = 510,000 a year / 12 = 42,500.
    who: 'S4 top slab',
    input: staff('s4', 200_000, {
      components: withOverride('trn', { overrideAmountMinor: R(20_000) }),
    }),
    expect: {
      gross: R(303_000),
      deductions: R(65_530),
      net: R(237_470),
      tax: R(42_500),
      lines: { 'Provident fund': R(20_000), 'Staff welfare': R(3_030), 'Income tax': R(42_500) },
    },
  },
  {
    // S5 middle slab. Gross 90,000+36,000+3,000+2,000 = 131,000. Taxable 128,000 x 12 = 1,536,000;
    // 30,000 + 15% of 336,000 = 80,400 a year / 12 = 6,700. PF 9,000; welfare 1,310.
    who: 'S5 15% slab',
    input: staff('s5', 90_000),
    expect: {
      gross: R(131_000),
      deductions: R(17_010),
      net: R(113_990),
      tax: R(6_700),
      lines: { 'Provident fund': R(9_000), 'Staff welfare': R(1_310), 'Income tax': R(6_700) },
    },
  },
  {
    // S6 odd paisa. Basic 33,333.00; allowance 40% = 13,333.20; gross 33,333+13,333.20+3,000+2,000 = 51,666.20.
    // PF 10% of basic = 3,333.30; welfare 1% of 51,666.20 = 516.662 -> 516.66. Taxable 48,666.20 x 12 = 583,994.40: no tax.
    who: 'S6 odd paisa',
    input: staff('s6', 33_333),
    expect: {
      gross: 5_166_620,
      deductions: 384_996,
      net: 4_781_624,
      tax: 0,
      lines: { 'House allowance': 1_333_320, 'Provident fund': 333_330, 'Staff welfare': 51_666 },
    },
  },
  {
    // S7 a half paisa rounds away from zero. Basic 25,002.50 (2,500,250 paisa); allowance 40% = 10,001.00;
    // gross 2,500,250+1,000,100+300,000+200,000 = 4,000,350. Welfare 1% = 40,003.5 -> 40,004. PF 250,025.
    // Taxable 37,003.50 x 12 = 444,042: no tax. Net 4,000,350 - 290,029 = 3,710,321.
    who: 'S7 half paisa',
    input: { ...staff('s7', 0), basicMinor: 2_500_250 },
    expect: {
      gross: 4_000_350,
      deductions: 290_029,
      net: 3_710_321,
      tax: 0,
      lines: { 'Staff welfare': 40_004, 'Provident fund': 250_025 },
    },
  },
  {
    // S8 two loans at once. Gross 60,000+24,000+3,000+2,000 = 89,000. PF 6,000; welfare 890.
    // Taxable 86,000 x 12 = 1,032,000; 5% of 432,000 = 21,600 / 12 = 1,800. Loans 10,000 + 7,500.
    // Deductions 6,000+890+1,800+17,500 = 26,190.
    who: 'S8 two loans',
    input: staff('s8', 60_000, {
      loans: [
        {
          installmentId: 'a1',
          loanId: 'a',
          label: 'Advance',
          seq: 1,
          of: 1,
          amountMinor: R(10_000),
        },
        { installmentId: 'b2', loanId: 'b', label: 'Loan', seq: 2, of: 12, amountMinor: R(7_500) },
      ],
    }),
    expect: {
      gross: R(89_000),
      deductions: R(26_190),
      net: R(62_810),
      tax: R(1_800),
      lines: { Advance: R(10_000), Loan: R(7_500), 'Income tax': R(1_800) },
    },
  },
  {
    // S9 exactly at the late-mark grace (2 of 2 free): no late line. Gross 45,000+18,000+3,000+2,000 = 68,000.
    // PF 4,500; welfare 680; taxable 65,000 x 12 = 780,000: 5% of 180,000 = 9,000 / 12 = 750.
    who: 'S9 late within grace',
    input: staff('s9', 45_000, { lateMarks: 2 }),
    expect: {
      gross: R(68_000),
      deductions: R(5_930),
      net: R(62_070),
      tax: R(750),
      lines: { 'Provident fund': R(4_500), 'Staff welfare': R(680), 'Income tax': R(750) },
    },
  },
  {
    // S10 absent 5 days AND 1 unpaid day. Gross 36,000+14,400+3,000+2,000 = 55,400; day rate 1,846.666 -> 1,846.67.
    // Absence 5 x 1,846.67 = 9,233.35; unpaid 1,846.67; together 11,080.02. PF 3,600; welfare 554.
    // Taxable 52,400 - 11,080.02 = 41,319.98 x 12 < 600,000: no tax.
    who: 'S10 absent + unpaid',
    input: staff('s10', 36_000, { absentDays: 5, unpaidLeaveDays: 1 }),
    expect: {
      gross: R(55_400),
      deductions: 1_523_402,
      net: 4_016_598,
      tax: 0,
      lines: {
        Absence: 923_335,
        'Unpaid leave': 184_667,
        'Provident fund': R(3_600),
        'Staff welfare': R(554),
      },
    },
  },
  {
    // S11 profile overrides: allowance 30% instead of 40%, medical set to 0. Gross 52,000+15,600+2,000 = 69,600.
    // PF 5,200; welfare 696; taxable 69,600 x 12 = 835,200; 5% of 235,200 = 11,760 / 12 = 980.
    who: 'S11 overrides',
    input: staff('s11', 52_000, {
      components: STRUCTURE.map((c) =>
        c.id === 'hra'
          ? { ...c, overrideBps: 3000 }
          : c.id === 'med'
            ? { ...c, overrideAmountMinor: 0 }
            : c,
      ),
    }),
    expect: {
      gross: R(69_600),
      deductions: R(6_876),
      net: R(62_724),
      tax: R(980),
      lines: {
        'House allowance': R(15_600),
        'Provident fund': R(5_200),
        'Staff welfare': R(696),
        'Income tax': R(980),
      },
    },
  },
  {
    // S12 taxable income exactly on a slab start: 100,000 a month = 1,200,000 a year -> 30,000 + 15% of 0 = 30,000 / 12 = 2,500.
    // Gross 70,000+28,000+3,000+2,000 = 103,000. PF 7,000; welfare 1,030.
    who: 'S12 on the slab start',
    input: staff('s12', 70_000),
    expect: {
      gross: R(103_000),
      deductions: R(10_530),
      net: R(92_470),
      tax: R(2_500),
      lines: { 'Provident fund': R(7_000), 'Staff welfare': R(1_030), 'Income tax': R(2_500) },
    },
  },
];

describe('payroll engine: the 12-staff hand-worked fixture (to the paisa)', () => {
  for (const f of FIXTURE) {
    it(f.who, () => {
      const s = calculateSlip(PERIOD, f.input);
      expect(s.grossMinor).toBe(f.expect.gross);
      expect(s.deductionsMinor).toBe(f.expect.deductions);
      expect(s.netMinor).toBe(f.expect.net);
      expect(s.taxMinor).toBe(f.expect.tax);
      expect(s.warnings).toEqual([]);
      for (const [label, amount] of Object.entries(f.expect.lines))
        expect(s.lines.find((l) => l.label === label)?.amountMinor, label).toBe(amount);
      // The slip is exactly the sum of its lines.
      const sum = (k: string) =>
        s.lines.filter((l) => l.kind === k).reduce((t, l) => t + l.amountMinor, 0);
      expect(sum('earning')).toBe(s.grossMinor);
      expect(sum('deduction')).toBe(s.deductionsMinor);
      expect(s.grossMinor - s.deductionsMinor).toBe(s.netMinor);
    });
  }

  it('run totals match the hand-added figures', () => {
    const t = totals(FIXTURE.map((f) => calculateSlip(PERIOD, f.input)));
    expect(t).toEqual({
      staff: 12,
      grossMinor: 109_502_970,
      deductionsMinor: 18_329_320,
      netMinor: 91_173_650,
      taxMinor: 5_652_667,
    });
  });

  it('explains each line in words', () => {
    const s2 = calculateSlip(PERIOD, FIXTURE[1]?.input as StaffInput);
    expect(s2.lines.find((l) => l.calc === 'per_unpaid_leave_day')?.explanation).toBe(
      '3 unpaid leave days × PKR 1,612',
    );
    const s3 = calculateSlip(PERIOD, FIXTURE[2]?.input as StaffInput);
    expect(s3.lines.find((l) => l.label === 'Late marks')?.explanation).toBe(
      '2 late marks × PKR 100 (4 less 2 free)',
    );
    expect(s3.lines.find((l) => l.label === 'Absence')?.explanation).toBe(
      '2 absent days × PKR 2,033.33',
    );
    expect(s3.lines.find((l) => l.label === 'Income tax')?.explanation).toContain(
      'slab from PKR 600,000',
    );
  });
});

describe('payroll engine: rules', () => {
  it('absence and unpaid leave together can never exceed the month pay', () => {
    // Gross 50,000: day rate 1,666.67 x 30 = 50,000.10 would be more than the pay, so it stops at 50,000.
    const input = staff('x', 30_000, {
      components: withOverride('trn', { overrideAmountMinor: R(5_000) }),
      absentDays: 30,
    });
    const s = calculateSlip(PERIOD, input);
    expect(s.grossMinor).toBe(R(50_000));
    expect(s.lines.find((l) => l.label === 'Absence')?.amountMinor).toBe(R(50_000));
    expect(s.lines.find((l) => l.label === 'Absence')?.explanation).toContain(
      'limited to the pay for the month',
    );
    // Nothing earned, nothing taxed; PF + welfare still apply, so the net is negative and is FLAGGED, never hidden.
    expect(s.taxableMinor).toBe(0);
    expect(s.netMinor).toBe(-R(3_500));
    expect(s.warnings).toContain('NEGATIVE_NET');
    // Absence is used first; unpaid leave gets what is left.
    const both = calculateSlip(PERIOD, { ...input, absentDays: 20, unpaidLeaveDays: 15 });
    const lop = both.lines.filter(
      (l) => l.calc === 'per_absent_day' || l.calc === 'per_unpaid_leave_day',
    );
    expect(lop.reduce((t, l) => t + l.amountMinor, 0)).toBe(R(50_000));
  });

  it('no tax table in force: tax is zero and a warning is raised (never an assumed rate)', () => {
    const s = calculateSlip({ ...PERIOD, taxTable: null }, staff('x', 200_000));
    expect(s.taxMinor).toBe(0);
    expect(s.warnings).toEqual(['NO_TAX_TABLE']);
  });

  it('half days are allowed, other fractions are refused', () => {
    const half = calculateSlip(PERIOD, staff('x', 30_000, { unpaidLeaveDays: 0.5 }));
    // gross 47,000: day 1,566.67 -> 156,667 paisa; half a day = 78,333.5 -> 78,334
    expect(half.lines.find((l) => l.calc === 'per_unpaid_leave_day')?.amountMinor).toBe(78_334);
    expect(() => calculateSlip(PERIOD, staff('x', 30_000, { absentDays: 0.3 }))).toThrow(
      RangeError,
    );
  });

  it('the day divisor can be the calendar month and a component can carry a flat per-day amount', () => {
    const cal = calculateSlip(
      { ...PERIOD, dayDivisor: null, taxTable: null },
      staff('x', 30_000, { unpaidLeaveDays: 1 }),
    );
    expect(cal.lines.find((l) => l.calc === 'per_unpaid_leave_day')?.rateMinor).toBe(
      divRound(R(47_000), 31),
    );
    const flat = comp('unp', 'Unpaid leave', 'deduction', 'per_unpaid_leave_day', 11, {
      amountMinor: R(1_000),
    });
    const s = calculateSlip(PERIOD, {
      ...staff('x', 30_000, { unpaidLeaveDays: 2 }),
      components: [HRA, flat],
    });
    expect(s.lines.find((l) => l.label === 'Unpaid leave')?.amountMinor).toBe(R(2_000));
  });

  it('a monthly-basis tax table is looked up on the month as it is', () => {
    const t = {
      ...TEST_SLABS,
      basis: 'monthly' as const,
      slabs: [{ fromMinor: 0, fixedMinor: R(100), bps: 100 }],
    };
    const s = calculateSlip({ ...PERIOD, taxTable: t }, staff('x', 50_000));
    // taxable 72,000: 100 + 1% of 72,000 = 820
    expect(s.taxMinor).toBe(R(820));
  });

  it('slab lookup: picks the highest slab that starts at or below the income', () => {
    expect(slabTax(TEST_SLABS.slabs, R(599_999)).tax).toBe(0);
    expect(slabTax(TEST_SLABS.slabs, R(600_000)).tax).toBe(0);
    expect(slabTax(TEST_SLABS.slabs, R(600_100)).tax).toBe(R(5));
    expect(slabTax(TEST_SLABS.slabs, R(2_400_000)).tax).toBe(R(210_000));
    expect(slabTax([], 5).tax).toBe(0);
  });

  it('an adjustment run nets earnings against deductions', () => {
    expect(
      adjustmentNet([
        { kind: 'earning', amountMinor: 500 },
        { kind: 'deduction', amountMinor: 200 },
      ]),
    ).toBe(300);
  });
});

describe('rounding helpers', () => {
  it('pct rounds half away from zero', () => {
    expect(pct(10_001, 1250)).toBe(1250);
    expect(pct(-10_001, 1250)).toBe(-1250);
    expect(pct(3, 5000)).toBe(2);
    expect(pct(0, 9999)).toBe(0);
    expect(() => pct(1.5, 100)).toThrow(RangeError);
  });
  it('divRound rounds half away from zero', () => {
    expect(divRound(5, 2)).toBe(3);
    expect(divRound(-5, 2)).toBe(-3);
    expect(divRound(7, 3)).toBe(2);
  });
  it('pkr drops zero paisa', () => {
    expect(pkr(161_200)).toBe('PKR 1,612');
    expect(pkr(203_333)).toBe('PKR 2,033.33');
    expect(pkr(5)).toBe('PKR 0.05');
  });
});

describe('loan schedule and periods', () => {
  it('splits the principal exactly, the odd paisa on the last installment', () => {
    const s = buildSchedule(10_000_000, 3, '2026-12');
    expect(s.map((i) => i.amountMinor)).toEqual([3_333_333, 3_333_333, 3_333_334]);
    expect(s.map((i) => i.period)).toEqual(['2026-12', '2027-01', '2027-02']);
    expect(s.reduce((t, i) => t + i.amountMinor, 0)).toBe(10_000_000);
  });
  it('refuses a schedule that cannot cover a paisa per installment', () => {
    expect(() => buildSchedule(2, 3, '2026-12')).toThrow(RangeError);
    expect(() => buildSchedule(100, 0, '2026-12')).toThrow(RangeError);
  });
  it('month arithmetic', () => {
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2027-02')).toBe(28);
    expect(lastDay('2026-12')).toBe('2026-12-31');
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });
});
