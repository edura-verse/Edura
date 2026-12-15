/** One CSV cell: formula prefixes neutralised, quoted when it holds a comma, quote or line break. */
export function csvCell(v: unknown): string {
  const s = String(v ?? '').replace(/\r\n?/g, '\n');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',');

/** 12345 -> "123.45": paisa as rupees for a file a bank or spreadsheet reads. */
export const rupees = (minor: number) => (minor / 100).toFixed(2);

export function csvFile(header: string[], rows: unknown[][]): string {
  return `${[csvRow(header), ...rows.map(csvRow)].join('\n')}\n`;
}
