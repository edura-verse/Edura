import { divRound, pct, pctText, pkr } from './money.js';

/**
 * The payroll engine (spec Stage 4). PURE: everything it needs is passed in (profile, attendance
 * counts, unpaid leave, loans due, the tax table), so a run is reproducible from its inputs and
 * the same inputs always give the same paisa. The readers that fetch those inputs are adapters.
 *
 * Rules, in one place:
 *  - Amounts are integer paisa; rates are basis points; every percentage goes through `pct()`
 *    (half away from zero) and rounds ONCE per line, never on a total.
 *  - gross = basic + earnings. Day rates are rounded to the paisa once, then multiplied by the
 *    days, so the payslip's "3 days x PKR 1,612" is exact arithmetic.
 *  - Days lost to absence or unpaid leave can never take away more than the month's gross.
 *  - Tax is on the taxable earnings actually earned: days lost reduce it. Tax tables are data
 *    the accountant enters; with none in force the tax line is zero and a warning is raised.
 */

export const CALCS = [
  'fixed',
  'bps_basic',
  'bps_gross',
  'per_absent_day',
  'per_late_mark',
  'per_unpaid_leave_day',
  'tax_table',
  'loan_installment',
] as const;
export type Calc = (typeof CALCS)[number];
/** What an earning may be (the rest depend on gross or on attendance, so they are deductions only). */
export const EARNING_CALCS: readonly Calc[] = ['fixed', 'bps_basic'];

export interface ComponentDef {
  id: string;
  name: string;
  kind: 'earning' | 'deduction';
  calc: Calc;
  /** fixed: the amount. per_late_mark / per_*_day: a flat amount per unit (null: use the day rate x bps). */
  amountMinor: number | null;
  /** bps_basic / bps_gross: the rate. per_*: the share of the day rate (default 10 000 = a full day). */
  bps: number | null;
  /** per_late_mark only: the first N late marks of a month cost nothing. */
  graceUnits: number;
  taxable: boolean;
  position: number;
}
/** A component as it applies to one person: the profile may override the amount or the rate. */
export interface StaffComponent extends ComponentDef {
  overrideAmountMinor?: number | null;
  overrideBps?: number | null;
}

export interface TaxSlab {
  /** Taxable income (in the table's basis) from which this slab starts. */
  fromMinor: number;
  fixedMinor: number;
  bps: number;
}
export interface TaxTableDef {
  id: string;
  name: string;
  /** annual: monthly taxable x 12 is looked up and the tax divided by 12; monthly: looked up as is. */
  basis: 'annual' | 'monthly';
  slabs: TaxSlab[];
}

export interface LoanDue {
  installmentId: string;
  loanId: string;
  label: string;
  seq: number;
  of: number;
  amountMinor: number;
}

export interface StaffInput {
  userId: string;
  basicMinor: number;
  components: StaffComponent[];
  absentDays: number;
  lateMarks: number;
  /** From Stage 3's read functions. Half days are allowed (0.5). */
  unpaidLeaveDays: number;
  loans: LoanDue[];
}
export interface PeriodInput {
  daysInMonth: number;
  /** null: the month's calendar days. */
  dayDivisor: number | null;
  taxTable: TaxTableDef | null;
}

export type LineCalc = Calc | 'basic' | 'loan' | 'adjustment';
export interface PayLine {
  componentId: string | null;
  loanInstallmentId: string | null;
  kind: 'earning' | 'deduction';
  calc: LineCalc;
  label: string;
  amountMinor: number;
  units: number | null;
  rateMinor: number | null;
  taxable: boolean;
  explanation: string;
  position: number;
}
export type Warning = 'NEGATIVE_NET' | 'NO_TAX_TABLE';
export interface Slip {
  userId: string;
  lines: PayLine[];
  basicMinor: number;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  taxableMinor: number;
  taxMinor: number;
  warnings: Warning[];
}

const LOAN_POSITION = 10_000;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Tax on `income` (in the table's basis) from the slab it falls in: fixed + rate on the part above the slab's start. */
export function slabTax(slabs: TaxSlab[], income: number): { tax: number; slab: TaxSlab | null } {
  let hit: TaxSlab | null = null;
  for (const s of slabs)
    if (s.fromMinor <= income && (!hit || s.fromMinor > hit.fromMinor)) hit = s;
  if (!hit) return { tax: 0, slab: null };
  return { tax: hit.fixedMinor + pct(income - hit.fromMinor, hit.bps), slab: hit };
}

export function calculateSlip(p: PeriodInput, s: StaffInput): Slip {
  if (!Number.isSafeInteger(s.basicMinor) || s.basicMinor < 0)
    throw new RangeError('basic must be a non-negative integer');
  for (const d of [s.absentDays, s.unpaidLeaveDays])
    if (!(d >= 0) || Math.round(d * 2) / 2 !== d)
      throw new RangeError('days must be whole or half days');
  const divisor = p.dayDivisor ?? p.daysInMonth;
  const comps = [...s.components].sort((a, b) => a.position - b.position);
  const lines: PayLine[] = [];
  const warnings: Warning[] = [];
  const line = (l: Omit<PayLine, 'loanInstallmentId' | 'units' | 'rateMinor'> & Partial<PayLine>) =>
    lines.push({ loanInstallmentId: null, units: null, rateMinor: null, ...l });

  // ── Earnings ──────────────────────────────────────────────────────────
  line({
    componentId: null,
    kind: 'earning',
    calc: 'basic',
    label: 'Basic salary',
    amountMinor: s.basicMinor,
    taxable: true,
    explanation: 'Basic salary',
    position: 0,
  });
  for (const c of comps) {
    if (c.kind !== 'earning') continue;
    let amount: number;
    let why: string;
    if (c.calc === 'bps_basic') {
      const bps = c.overrideBps ?? c.bps ?? 0;
      amount = pct(s.basicMinor, bps);
      why = `${pctText(bps)} of basic ${pkr(s.basicMinor)}`;
    } else {
      amount = c.overrideAmountMinor ?? c.amountMinor ?? 0;
      why = `Fixed ${pkr(amount)}${c.overrideAmountMinor != null ? ' (set for this person)' : ''}`;
    }
    if (amount !== 0)
      line({
        componentId: c.id,
        kind: 'earning',
        calc: c.calc,
        label: c.name,
        amountMinor: amount,
        taxable: c.taxable,
        explanation: why,
        position: c.position,
      });
  }
  const gross = lines.reduce((t, l) => t + l.amountMinor, 0);
  const taxableEarned = lines.filter((l) => l.taxable).reduce((t, l) => t + l.amountMinor, 0);
  /** One day's (or one unit's) pay: gross x share / divisor, rounded to the paisa once. */
  const unitRate = (bps: number) => divRound(gross * bps, divisor * 10_000);

  // ── Deductions that do not depend on tax ──────────────────────────────
  let lopLeft = gross; // absence + unpaid leave together can never exceed the month's pay
  let lopTotal = 0;
  const loanComp = comps.find((c) => c.calc === 'loan_installment');
  for (const c of comps) {
    if (c.kind !== 'deduction' || c.calc === 'tax_table' || c.calc === 'loan_installment') continue;
    const flat = c.overrideAmountMinor ?? c.amountMinor;
    const bps = c.overrideBps ?? c.bps;
    let amount = 0;
    let units: number | null = null;
    let rate: number | null = null;
    let why = '';
    switch (c.calc) {
      case 'fixed':
        amount = flat ?? 0;
        why = `Fixed ${pkr(amount)}${c.overrideAmountMinor != null ? ' (set for this person)' : ''}`;
        break;
      case 'bps_basic':
        amount = pct(s.basicMinor, bps ?? 0);
        why = `${pctText(bps ?? 0)} of basic ${pkr(s.basicMinor)}`;
        break;
      case 'bps_gross':
        amount = pct(gross, bps ?? 0);
        why = `${pctText(bps ?? 0)} of gross ${pkr(gross)}`;
        break;
      case 'per_absent_day':
      case 'per_unpaid_leave_day': {
        const days = c.calc === 'per_absent_day' ? s.absentDays : s.unpaidLeaveDays;
        if (days <= 0) break;
        rate = flat ?? unitRate(bps ?? 10_000);
        units = days;
        amount = divRound(Math.round(days * 2) * rate, 2);
        const word = c.calc === 'per_absent_day' ? 'absent day' : 'unpaid leave day';
        why = `${days} ${word}${days === 1 ? '' : 's'} × ${pkr(rate)}`;
        if (amount > lopLeft) {
          amount = lopLeft;
          why += ' (limited to the pay for the month)';
        }
        lopLeft -= amount;
        lopTotal += amount;
        break;
      }
      case 'per_late_mark': {
        const owed = Math.max(0, s.lateMarks - c.graceUnits);
        if (owed <= 0) break;
        rate = flat ?? unitRate(bps ?? 10_000);
        units = owed;
        amount = owed * rate;
        why = `${plural(owed, 'late mark')} × ${pkr(rate)}`;
        if (c.graceUnits > 0) why += ` (${s.lateMarks} less ${c.graceUnits} free)`;
        break;
      }
    }
    if (amount !== 0)
      line({
        componentId: c.id,
        kind: 'deduction',
        calc: c.calc,
        label: c.name,
        amountMinor: amount,
        units,
        rateMinor: rate,
        taxable: false,
        explanation: why,
        position: c.position,
      });
  }

  // ── Tax ───────────────────────────────────────────────────────────────
  const taxableMinor = Math.max(0, taxableEarned - lopTotal);
  let taxMinor = 0;
  for (const c of comps) {
    if (c.kind !== 'deduction' || c.calc !== 'tax_table') continue;
    const t = p.taxTable;
    if (!t) {
      warnings.push('NO_TAX_TABLE');
      continue;
    }
    const annual = t.basis === 'annual';
    const income = annual ? taxableMinor * 12 : taxableMinor;
    const { tax, slab } = slabTax(t.slabs, income);
    const monthly = annual ? divRound(tax, 12) : tax;
    taxMinor += monthly;
    if (monthly !== 0)
      line({
        componentId: c.id,
        kind: 'deduction',
        calc: 'tax_table',
        label: c.name,
        amountMinor: monthly,
        taxable: false,
        explanation:
          `Taxable ${pkr(taxableMinor)} a month${annual ? ` × 12 = ${pkr(income)} a year` : ''}; ` +
          `${t.name}, slab from ${pkr(slab?.fromMinor ?? 0)}: ${pkr(slab?.fixedMinor ?? 0)} + ` +
          `${pctText(slab?.bps ?? 0)} of ${pkr(income - (slab?.fromMinor ?? 0))} = ${pkr(tax)}` +
          `${annual ? ' a year, ÷ 12' : ''}`,
        position: c.position,
      });
  }

  // ── Loans and advances: whatever installments are due this month ──────
  for (const l of s.loans)
    line({
      componentId: loanComp?.id ?? null,
      loanInstallmentId: l.installmentId,
      kind: 'deduction',
      calc: 'loan',
      label: l.label,
      amountMinor: l.amountMinor,
      taxable: false,
      explanation: `Installment ${l.seq} of ${l.of}`,
      position: loanComp?.position ?? LOAN_POSITION,
    });

  lines.sort((a, b) => a.position - b.position);
  const deductions = lines
    .filter((l) => l.kind === 'deduction')
    .reduce((t, l) => t + l.amountMinor, 0);
  const net = gross - deductions;
  if (net < 0) warnings.push('NEGATIVE_NET');
  return {
    userId: s.userId,
    lines,
    basicMinor: s.basicMinor,
    grossMinor: gross,
    deductionsMinor: deductions,
    netMinor: net,
    taxableMinor,
    taxMinor,
    warnings,
  };
}

/** Run totals. Sums of line results, never re-rounded. */
export function totals(slips: Slip[]) {
  return slips.reduce(
    (t, s) => ({
      staff: t.staff + 1,
      grossMinor: t.grossMinor + s.grossMinor,
      deductionsMinor: t.deductionsMinor + s.deductionsMinor,
      netMinor: t.netMinor + s.netMinor,
      taxMinor: t.taxMinor + s.taxMinor,
    }),
    { staff: 0, grossMinor: 0, deductionsMinor: 0, netMinor: 0, taxMinor: 0 },
  );
}

/** What an adjustment run adds up to for one person: earnings less deductions. */
export function adjustmentNet(items: { kind: 'earning' | 'deduction'; amountMinor: number }[]) {
  return items.reduce((t, i) => t + (i.kind === 'earning' ? i.amountMinor : -i.amountMinor), 0);
}
