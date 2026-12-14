import { fmtDate, pkr } from '../../../lib/format';

export type Cell = string | number | null;
export interface Column {
  key: string;
  label: string;
  type: 'text' | 'int' | 'money' | 'percent' | 'date';
}

/** Basis points (7525) -> "75.3%"; null -> a dash. */
export const bps = (v: number | null | undefined): string =>
  v === null || v === undefined ? '—' : `${(v / 100).toFixed(1)}%`;

/** One report cell as the person reads it: money in rupees, percent from basis points, dates written out. */
export function show(type: Column['type'], v: Cell): string {
  if (v === null || v === '') return '—';
  if (type === 'money') return pkr(Number(v));
  if (type === 'percent') return bps(Number(v));
  if (type === 'date') return fmtDate(String(v));
  if (type === 'int') return Number(v).toLocaleString('en-PK');
  return String(v);
}

export const PERIODS: [string, string][] = [
  ['yesterday', 'Yesterday'],
  ['last_7_days', 'Last 7 days'],
  ['last_30_days', 'Last 30 days'],
  ['this_month', 'This month'],
  ['last_month', 'Last month'],
];
