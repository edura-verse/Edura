/**
 * Straight-line depreciation, computed when a report is asked for and never stored (spec section 5,
 * Stage 8). Whole months only: a month counts once its day-of-month has come round. Money is int
 * paisa; the one rounding (half up, on the accumulated amount) happens once, never on a total.
 */
export interface Depreciable {
  /** YYYY-MM-DD */
  purchaseDate: string;
  costMinor: number;
  salvageMinor: number;
  /** null = not depreciated (land, books...): book value stays at cost. */
  usefulLifeMonths: number | null;
  /** YYYY-MM-DD the asset was disposed of; depreciation stops there. */
  disposedOn?: string | null;
}

export interface DepreciationRow {
  /** What may be written off over the life: cost less salvage (never below zero). */
  depreciableMinor: number;
  /** One month's share, rounded for display only; accumulated is computed from the whole, not from this. */
  monthlyMinor: number;
  monthsUsed: number;
  accumulatedMinor: number;
  bookValueMinor: number;
  fullyDepreciated: boolean;
}

const ymd = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error(`not a date: ${s}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])] as const;
};

/** Complete months from `from` to `to` (0 when `to` is earlier). 31 Jan to 28 Feb is 0, to 1 Mar is 1. */
export function monthsBetween(from: string, to: string): number {
  const [fy, fm, fd] = ymd(from);
  const [ty, tm, td] = ymd(to);
  return Math.max(0, (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0));
}

export function depreciation(a: Depreciable, asOf: string): DepreciationRow {
  const depreciable = Math.max(0, a.costMinor - a.salvageMinor);
  const life = a.usefulLifeMonths;
  if (!life || life <= 0) {
    return {
      depreciableMinor: depreciable,
      monthlyMinor: 0,
      monthsUsed: 0,
      accumulatedMinor: 0,
      bookValueMinor: a.costMinor,
      fullyDepreciated: false,
    };
  }
  const end = a.disposedOn && a.disposedOn < asOf ? a.disposedOn : asOf;
  const used = Math.min(monthsBetween(a.purchaseDate, end), life);
  // round half up of depreciable * used / life, in integers
  const accumulated = Math.floor((2 * depreciable * used + life) / (2 * life));
  return {
    depreciableMinor: depreciable,
    monthlyMinor: Math.round(depreciable / life),
    monthsUsed: used,
    accumulatedMinor: accumulated,
    bookValueMinor: a.costMinor - accumulated,
    fullyDepreciated: used >= life,
  };
}
