import PDFDocument from 'pdfkit';
import type { LetterSchool } from '../../letters/application/letter-pdf.js';
import { pkr } from '../domain/money.js';

export interface PayslipLine {
  kind: 'earning' | 'deduction';
  label: string;
  amountMinor: number;
  explanation: string;
}
export interface PayslipDoc {
  title: string;
  period: string;
  periodLabel: string;
  campus: string;
  adjusts: string | null;
  name: string;
  employeeId: string | null;
  designation: string | null;
  department: string | null;
  bankName: string | null;
  ibanMasked: string | null;
  lines: PayslipLine[];
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  paid: { on: string; method: string } | null;
  /** Not yet approved: stamped so nobody mistakes a preview for a payslip. */
  draft: boolean;
  showPaisa: boolean;
  payDay: number;
}

const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#c9d1d6';
const M = 48;

const money = (minor: number, paisa: boolean) =>
  pkr(paisa ? minor : Math.round(minor / 100) * 100).replace('PKR ', '');

/** A4 portrait, one payslip per page: letterhead, employee block, earnings and deductions, totals. */
export function renderPayslips(
  school: LetterSchool,
  slips: PayslipDoc[],
  timeoutMs = 10_000,
): Promise<Buffer> {
  const run = (logo: Buffer | null) =>
    new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('payslip PDF timed out')), timeoutMs);
      const doc = new PDFDocument({
        size: 'A4',
        margin: M,
        autoFirstPage: false,
        info: {
          Title: slips.length === 1 ? (slips[0]?.title ?? 'Payslip') : 'Payslips',
          Producer: 'Edura',
          Creator: 'Edura',
        },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => {
        clearTimeout(timer);
        resolve(Buffer.concat(chunks));
      });
      doc.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      const brand = /^#[0-9a-f]{6}$/i.test(school.brandColor ?? '')
        ? (school.brandColor as string)
        : '#1e4d3b';
      for (const s of slips) {
        doc.addPage();
        const W = doc.page.width - 2 * M;
        let tx = M;
        if (logo) {
          doc.image(logo, M, M, { fit: [48, 48], valign: 'center' });
          tx = M + 60;
        }
        doc.fillColor(brand).font('Helvetica-Bold').fontSize(16);
        doc.text(school.name, tx, M + 2, { width: W - (tx - M), lineBreak: false, ellipsis: true });
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
        doc.text([school.address, school.phone].filter(Boolean).join('  ·  '), tx, M + 24, {
          width: W - (tx - M),
          height: 22,
          ellipsis: true,
        });
        doc
          .moveTo(M, M + 58)
          .lineTo(M + W, M + 58)
          .lineWidth(0.8)
          .strokeColor(RULE)
          .stroke();

        doc.font('Helvetica-Bold').fontSize(15).fillColor(INK);
        doc.text(s.title, M, M + 72, { width: W, align: 'center' });
        doc.font('Helvetica').fontSize(10).fillColor(MUTED);
        doc.text(s.adjusts ? `Correction to ${s.adjusts}` : s.periodLabel, M, M + 92, {
          width: W,
          align: 'center',
        });

        // Employee block: two columns of label / value.
        const info: [string, string][] = [
          ['Name', s.name],
          ['Employee ID', s.employeeId ?? '-'],
          ['Designation', s.designation ?? '-'],
          ['Department', s.department ?? '-'],
          ['Campus', s.campus],
          ['Bank account', [s.bankName, s.ibanMasked].filter(Boolean).join('  ') || '-'],
        ];
        let y = M + 120;
        info.forEach(([k, v], i) => {
          const x = M + (i % 2) * (W / 2);
          const yy = y + Math.floor(i / 2) * 18;
          doc
            .font('Helvetica')
            .fontSize(8.5)
            .fillColor(MUTED)
            .text(k, x, yy, { width: 80, lineBreak: false });
          doc
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .fillColor(INK)
            .text(v, x + 82, yy - 1, { width: W / 2 - 90, lineBreak: false, ellipsis: true });
        });
        y += Math.ceil(info.length / 2) * 18 + 14;

        const col = (title: string, kind: 'earning' | 'deduction', x: number, total: number) => {
          let cy = y;
          doc.rect(x, cy, W / 2 - 8, 20).fill('#eef3f1');
          doc
            .fillColor(INK)
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .text(title, x + 8, cy + 6, { width: W / 2 - 100, lineBreak: false });
          doc.text('PKR', x + W / 2 - 80, cy + 6, { width: 64, align: 'right', lineBreak: false });
          cy += 26;
          for (const l of s.lines.filter((l) => l.kind === kind)) {
            doc.font('Helvetica-Bold').fontSize(9).fillColor(INK);
            doc.text(l.label, x + 8, cy, { width: W / 2 - 100, lineBreak: false, ellipsis: true });
            doc.text(money(l.amountMinor, s.showPaisa), x + W / 2 - 88, cy, {
              width: 72,
              align: 'right',
              lineBreak: false,
            });
            doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
            doc.text(l.explanation, x + 8, cy + 11, {
              width: W / 2 - 24,
              height: 20,
              ellipsis: true,
            });
            cy += doc.heightOfString(l.explanation, { width: W / 2 - 24 }) > 10 ? 34 : 24;
          }
          doc
            .moveTo(x, cy)
            .lineTo(x + W / 2 - 8, cy)
            .lineWidth(0.6)
            .strokeColor(RULE)
            .stroke();
          doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK);
          doc.text(kind === 'earning' ? 'Total earnings' : 'Total deductions', x + 8, cy + 6, {
            width: W / 2 - 100,
            lineBreak: false,
          });
          doc.text(money(total, s.showPaisa), x + W / 2 - 88, cy + 6, {
            width: 72,
            align: 'right',
            lineBreak: false,
          });
          return cy + 24;
        };
        const yL = col('Earnings', 'earning', M, s.grossMinor);
        const yR = col('Deductions', 'deduction', M + W / 2 + 8, s.deductionsMinor);
        y = Math.max(yL, yR) + 10;

        doc.rect(M, y, W, 34).fill(brand);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(12);
        doc.text('Net pay', M + 12, y + 11, { width: 200, lineBreak: false });
        doc.text(`PKR ${money(s.netMinor, s.showPaisa)}`, M + W - 212, y + 11, {
          width: 200,
          align: 'right',
          lineBreak: false,
        });
        y += 46;
        doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
        const status = s.draft
          ? 'DRAFT: this payslip has not been approved and may change.'
          : s.paid
            ? `Paid on ${s.paid.on} by ${s.paid.method.replace('_', ' ')}.`
            : `To be paid on day ${s.payDay} of the month.`;
        doc.text(status, M, y, { width: W });
        doc.text('This payslip is computer generated and needs no signature.', M, y + 14, {
          width: W,
        });
        if (s.draft) {
          doc.save().rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
          doc.fillColor('#d64545').opacity(0.18).font('Helvetica-Bold').fontSize(64);
          doc.text('DRAFT', 0, doc.page.height / 2 - 32, {
            width: doc.page.width,
            align: 'center',
            lineBreak: false,
          });
          doc.restore();
        }
      }
      doc.end();
    });
  return run(school.logo).catch((e) => {
    if (!school.logo) throw e;
    return run(null);
  });
}
