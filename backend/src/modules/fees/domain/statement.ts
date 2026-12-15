/** Bank statement reading and matching: pure functions, no database. */

export const MAX_STATEMENT_LINES = 5000;

/** Splits CSV text into rows. Handles quotes, doubled quotes, CRLF, a BOM, and , ; or tab as the separator. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].reduce((best, c) =>
    first.split(c).length > first.split(best).length ? c : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** "1,234.50", "PKR 1234", "(500)" -> paisa as an integer. Null when it is not an amount. No floats. */
export function parseAmountMinor(raw: string): number | null {
  const s = raw.replace(/pkr|rs\.?/gi, '').replace(/[,\s]/g, '');
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const minor = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || 0);
  return Number.isSafeInteger(minor) ? (m[1] ? -minor : minor) : null;
}

export type DateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'DD-MM-YYYY';
export const DATE_FORMATS: DateFormat[] = ['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD-MM-YYYY'];

/** A statement date in the chosen format to YYYY-MM-DD, or null when it is not a real calendar day. */
export function parseDate(raw: string, fmt: DateFormat): string | null {
  const m = /^(\d{1,4})[-/](\d{1,2})[-/](\d{1,4})/.exec(raw.trim());
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [y, mo, d] =
    fmt === 'YYYY-MM-DD' ? [a, b, c] : fmt === 'MM/DD/YYYY' ? [c, a, b] : [c, b, a];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1990 || t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d)
    return null;
  return t.toISOString().slice(0, 10);
}

export interface StatementMapping {
  dateFormat: DateFormat;
  /** Header names (case-insensitive). */
  date: string;
  description: string;
  reference?: string | null;
  credit: string;
}

export interface StatementLine {
  lineNo: number;
  postedOn: string;
  description: string;
  reference: string | null;
  creditMinor: number;
}

/** Reads money-in lines. Rows that are not credits (withdrawals, blanks) are counted as skipped; bad rows reported. */
export function readStatement(
  rows: string[][],
  m: StatementMapping,
): { lines: StatementLine[]; skipped: number; errors: { line: number; message: string }[] } {
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const col = (name: string | null | undefined) =>
    name ? head.indexOf(name.trim().toLowerCase()) : -1;
  const [iDate, iDesc, iRef, iCredit] = [
    col(m.date),
    col(m.description),
    col(m.reference),
    col(m.credit),
  ];
  const missing = [
    iDate < 0 && `date column "${m.date}"`,
    iDesc < 0 && `description column "${m.description}"`,
    iCredit < 0 && `credit column "${m.credit}"`,
    m.reference && iRef < 0 && `reference column "${m.reference}"`,
  ].filter(Boolean);
  if (missing.length)
    return {
      lines: [],
      skipped: 0,
      errors: [{ line: 1, message: `The file has no ${missing.join(', ')}.` }],
    };
  const lines: StatementLine[] = [];
  const errors: { line: number; message: string }[] = [];
  let skipped = 0;
  for (const [k, r] of rows.slice(1).entries()) {
    const lineNo = k + 2;
    const credit = (r[iCredit] ?? '').trim();
    if (!credit) {
      skipped++;
      continue;
    }
    const amount = parseAmountMinor(credit);
    if (amount === null) {
      errors.push({ line: lineNo, message: 'Not an amount.' });
      continue;
    }
    if (amount <= 0) {
      skipped++;
      continue;
    }
    const postedOn = parseDate(r[iDate] ?? '', m.dateFormat);
    if (!postedOn) {
      errors.push({ line: lineNo, message: 'Not a valid date.' });
      continue;
    }
    lines.push({
      lineNo,
      postedOn,
      description: (r[iDesc] ?? '').trim().slice(0, 500),
      reference: iRef >= 0 ? (r[iRef] ?? '').trim().slice(0, 200) || null : null,
      creditMinor: amount,
    });
  }
  return { lines, skipped, errors };
}

export interface Candidate {
  paymentId: string;
  voucherNo: number;
  amountMinor: number;
  receivedOn: string;
}

export interface Matched {
  status: 'unmatched' | 'suggested' | 'ambiguous';
  /** The one suggestion, when status is suggested. */
  paymentId: string | null;
  candidates: string[];
  matchedBy: 'voucher_no' | 'amount_date' | null;
}

const days = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
export const WINDOW_DAYS = 2;

/**
 * Suggests the payment behind each statement line. First by a voucher number written in the line's
 * description or reference (with the same amount), then by the same amount within two days. A line with
 * one candidate is "suggested", with several "ambiguous", with none "unmatched". Two lines that would
 * claim the same payment are both made ambiguous. Nothing is posted: a person confirms.
 */
export function matchLines(lines: StatementLine[], payments: Candidate[]): Matched[] {
  const byNo = new Map<number, Candidate[]>();
  const byAmount = new Map<number, Candidate[]>();
  for (const p of payments) {
    byNo.set(p.voucherNo, [...(byNo.get(p.voucherNo) ?? []), p]);
    byAmount.set(p.amountMinor, [...(byAmount.get(p.amountMinor) ?? []), p]);
  }
  const out: Matched[] = lines.map((l) => {
    const text = `${l.description} ${l.reference ?? ''}`;
    const nos = [...text.matchAll(/(?<!\d)\d{6,10}(?!\d)/g)].map((x) => Number(x[0]));
    const viaNo = [
      ...new Map(
        nos
          .flatMap((n) => byNo.get(n) ?? [])
          .filter((p) => p.amountMinor === l.creditMinor)
          .map((p) => [p.paymentId, p]),
      ).values(),
    ];
    const viaAmount = (byAmount.get(l.creditMinor) ?? []).filter(
      (p) => Math.abs(days(p.receivedOn) - days(l.postedOn)) <= WINDOW_DAYS,
    );
    const [found, by] = viaNo.length
      ? ([viaNo, 'voucher_no'] as const)
      : ([viaAmount, 'amount_date'] as const);
    if (!found.length)
      return { status: 'unmatched', paymentId: null, candidates: [], matchedBy: null };
    const ids = found.map((p) => p.paymentId);
    return found.length === 1
      ? { status: 'suggested', paymentId: ids[0] as string, candidates: ids, matchedBy: by }
      : { status: 'ambiguous', paymentId: null, candidates: ids, matchedBy: by };
  });
  const claims = new Map<string, number>();
  for (const m of out)
    if (m.status === 'suggested')
      claims.set(m.paymentId as string, (claims.get(m.paymentId as string) ?? 0) + 1);
  for (const m of out)
    if (m.status === 'suggested' && (claims.get(m.paymentId as string) ?? 0) > 1) {
      m.status = 'ambiguous';
      m.paymentId = null;
    }
  return out;
}
