import PDFDocument from 'pdfkit';
import { buildXlsx } from '../../../platform/export/xlsx.js';
import type { Cell, ExportFormat, ReportColumn } from '../domain/registry.js';

export interface Table {
  title: string;
  /** Lines under the title: the filters used, who made it, when. */
  subtitle: string[];
  columns: ReportColumn[];
  rows: Cell[][];
  totals?: Cell[];
}

/** One cell as a person reads it. */
export function show(v: Cell, type: ReportColumn['type']): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (type === 'money')
    return (v / 100).toLocaleString('en-PK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  if (type === 'percent') return `${(v / 100).toFixed(2)}%`;
  return String(v);
}

/** A cell as a spreadsheet number: money in rupees, percent as a percentage. Text stays text. */
const numeric = (v: Cell, type: ReportColumn['type']): Cell => {
  if (typeof v !== 'number') return v;
  if (type === 'money' || type === 'percent') return v / 100;
  return v;
};

/**
 * Spreadsheet programs run a cell that starts with = + - @ (or a tab / CR) as a formula. Text from
 * the database (a student's name, a note) must never do that: it gets a leading quote. Numbers are
 * written as numbers and never touched, so a negative amount stays an amount.
 */
export const csvText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

function csvCell(v: Cell): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v) : csvText(v.replace(/\r\n?/g, '\n'));
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(t: Table): Buffer {
  const line = (cells: Cell[]) => cells.map(csvCell).join(',');
  const out = [line(t.columns.map((c) => c.label))];
  for (const r of t.rows) out.push(line(r.map((v, i) => numeric(v, t.columns[i]?.type ?? 'text'))));
  if (t.totals) out.push(line(t.totals.map((v, i) => numeric(v, t.columns[i]?.type ?? 'text'))));
  // The BOM lets Excel read the Urdu and other non-ASCII names as UTF-8.
  return Buffer.from(`﻿${out.join('\r\n')}\r\n`, 'utf8');
}

export function toXlsx(t: Table): Buffer {
  const head: Cell[][] = [[t.title], ...t.subtitle.map((s) => [s]), []];
  const body = t.rows.map((r) => r.map((v, i) => numeric(v, t.columns[i]?.type ?? 'text')));
  const rows: Cell[][] = [...head, t.columns.map((c) => c.label), ...body];
  if (t.totals) rows.push(t.totals.map((v, i) => numeric(v, t.columns[i]?.type ?? 'text')));
  return buildXlsx(t.title.slice(0, 31), rows);
}

const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#c9d1d6';

/** A landscape A4 table: the header repeats on every page; long text is cut with an ellipsis. */
export function toPdf(t: Table): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = doc.page.width - 72;
    // Text columns get more room than numbers.
    const weight = t.columns.map((c) => (c.type === 'text' ? 2.4 : c.type === 'date' ? 1.2 : 1));
    const total = weight.reduce((a, b) => a + b, 0);
    const xs: number[] = [];
    const ws = weight.map((w) => (w / total) * width);
    ws.reduce((x, w) => {
      xs.push(x);
      return x + w;
    }, 36);
    const right = (c: ReportColumn) =>
      c.type === 'int' || c.type === 'money' || c.type === 'percent';
    const rowH = 16;
    const cells = (vals: string[], y: number, bold: boolean) => {
      doc
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8)
        .fillColor(INK);
      vals.forEach((s, i) => {
        const c = t.columns[i];
        doc.text(s, (xs[i] ?? 36) + 3, y + 4, {
          width: (ws[i] ?? 60) - 6,
          height: rowH - 4,
          lineBreak: false,
          ellipsis: true,
          align: c && right(c) ? 'right' : 'left',
        });
      });
    };
    const header = () => {
      const y = doc.y;
      doc.rect(36, y, width, rowH).fill('#eef2f4');
      cells(
        t.columns.map((c) => c.label),
        y,
        true,
      );
      doc.y = y + rowH;
    };
    doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text(t.title, 36, 36);
    doc.font('Helvetica').fontSize(8).fillColor(MUTED);
    for (const s of t.subtitle) doc.text(s);
    doc.moveDown(0.6);
    header();
    const all = t.totals ? [...t.rows, t.totals] : t.rows;
    all.forEach((r, k) => {
      if (doc.y + rowH > doc.page.height - 50) {
        doc.addPage();
        header();
      }
      const y = doc.y;
      cells(
        r.map((v, i) => show(v, t.columns[i]?.type ?? 'text')),
        y,
        Boolean(t.totals) && k === all.length - 1,
      );
      doc
        .moveTo(36, y + rowH)
        .lineTo(36 + width, y + rowH)
        .strokeColor(RULE)
        .lineWidth(0.4)
        .stroke();
      doc.y = y + rowH;
    });
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      doc
        .font('Helvetica')
        .fontSize(7)
        .fillColor(MUTED)
        .text(`Page ${i + 1} of ${pages.count}`, 36, doc.page.height - 28, {
          width,
          align: 'right',
          lineBreak: false,
        });
    }
    doc.end();
  });
}

export const CONTENT_TYPE: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

export async function render(t: Table, format: ExportFormat): Promise<Buffer> {
  if (format === 'csv') return toCsv(t);
  if (format === 'xlsx') return toXlsx(t);
  return toPdf(t);
}

/** A safe download name: letters, digits and dashes only. */
export const fileName = (title: string, format: ExportFormat, stamp: string) =>
  `${title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}-${stamp}.${format}`;
