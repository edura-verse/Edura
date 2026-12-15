export type Cell = string | number | null;

/** One CSV cell. Text that would run as a spreadsheet formula (= + - @ tab CR) is neutralised with a quote. */
export function csvCell(v: Cell): string {
  // A bare CR would end the row in some readers and start an unguarded cell, so make it LF and quote it.
  const s = String(v ?? '').replace(/\r\n?/g, '\n');
  const safe = typeof v === 'number' ? s : /^[=+\-@\t]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const toCsv = (rows: Cell[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

/** Paisa as rupees with two decimals, for exports ("1234.50"). */
export const rupees = (minor: number) => (minor / 100).toFixed(2);
