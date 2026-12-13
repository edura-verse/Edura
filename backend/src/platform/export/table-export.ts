import type { FastifyReply } from 'fastify';
import { buildXlsx } from './xlsx.js';

export interface ExportColumn<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
}

/** One CSV cell: quoted when needed, and text that would run as a spreadsheet formula is defused. */
export function csvCell(v: unknown): string {
  // A bare CR would end the row in some readers and start an unguarded cell, so make it LF.
  const s = String(v ?? '').replace(/\r\n?/g, '\n');
  const safe = /^[=@\t]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().-]*$/.test(s)) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** UTF-8 with a byte-order mark so Excel reads Urdu and accented names correctly. */
export function csvOf<T>(cols: ExportColumn<T>[], rows: T[]): string {
  const lines = [cols.map((c) => csvCell(c.header)).join(',')];
  for (const r of rows) lines.push(cols.map((c) => csvCell(c.value(r))).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

export function xlsxOf<T>(name: string, cols: ExportColumn<T>[], rows: T[]): Buffer {
  return buildXlsx(name, [
    cols.map((c) => c.header),
    ...rows.map((r) => cols.map((c) => c.value(r) ?? null)),
  ]);
}

/**
 * Sends `rows` as a download. Use inside a controller with `@Res({ passthrough: true }) reply`
 * and `return sendExport(reply, p.format, 'approvals', cols, rows)`.
 */
export function sendExport<T>(
  reply: FastifyReply,
  format: 'csv' | 'xlsx',
  name: string,
  cols: ExportColumn<T>[],
  rows: T[],
): Buffer | string {
  const stamp = new Date().toISOString().slice(0, 10);
  const safeName = name.replace(/[^a-z0-9-]/gi, '-');
  reply.header('content-disposition', `attachment; filename="${safeName}-${stamp}.${format}"`);
  if (format === 'csv') {
    reply.header('content-type', 'text/csv; charset=utf-8');
    return csvOf(cols, rows);
  }
  reply.header(
    'content-type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  return xlsxOf(name, cols, rows);
}
