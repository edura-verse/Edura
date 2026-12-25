import PDFDocument from 'pdfkit';
import type { VoucherSchool } from '../../fees/application/voucher-pdf.js';

export interface DateSheetRow {
  date: string;
  /** A paper: subject, time and format. A holiday has only `holiday`. */
  subject?: string;
  startTime?: string;
  endTime?: string;
  format?: string;
  holiday?: string;
}

export interface DateSheetClass {
  /** "Grade 5 · A": the page heading. */
  name: string;
  rows: DateSheetRow[];
}

const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#c3cad0';
const FILL = '#f1f3f5';
const FORMAT: Record<string, string> = {
  written: 'Written',
  oral: 'Oral',
  practical: 'Practical',
  mcq: 'MCQ',
};
const weekday = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
const dayMonth = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** One A4 page per class: the school on top, the exam name, then that class's own date sheet. */
export function renderDateSheets(
  school: VoucherSchool,
  exam: string,
  classes: DateSheetClass[],
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    autoFirstPage: false,
    info: { Title: `Date sheet: ${exam}`, Producer: 'Edura', Creator: 'Edura' },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const brand = /^#[0-9a-f]{6}$/i.test(school.brandColor ?? '')
    ? (school.brandColor as string)
    : '#1e4d3b';
  const L = 48;
  const COLS = [
    { h: 'Date', w: 110 },
    { h: 'Day', w: 90 },
    { h: 'Subject', w: 150 },
    { h: 'Time', w: 90 },
    { h: 'Paper', w: 57 },
  ];
  const W = COLS.reduce((n, c) => n + c.w, 0);

  for (const cls of classes) {
    doc.addPage();
    let y = 48;
    let hasLogo = false;
    if (school.logo) {
      try {
        doc.image(school.logo, L, y, { fit: [52, 52] });
        hasLogo = true;
      } catch {
        // A logo pdfkit cannot read must never stop the date sheet.
      }
    }
    const tx = hasLogo ? L + 64 : L;
    doc
      .font('Helvetica-Bold')
      .fontSize(16)
      .fillColor(INK)
      .text(school.name, tx, y + 2, { width: W - (tx - L), height: 22, ellipsis: true });
    const contact = [school.address, school.phone, school.email].filter(Boolean).join(' · ');
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    if (contact) doc.text(contact, tx, y + 26, { width: W - (tx - L), height: 24, ellipsis: true });
    y = 112;
    doc.rect(L, y, W, 3).fill(brand);
    y += 16;
    doc.font('Helvetica-Bold').fontSize(11).fillColor(brand).text('DATE SHEET', L, y);
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor(INK)
      .text(exam, L, y + 16, { width: W, height: 24, ellipsis: true });
    doc
      .font('Helvetica-Bold')
      .fontSize(13)
      .fillColor(INK)
      .text(cls.name, L, y + 44, { width: W, height: 18, ellipsis: true });
    y += 78;

    const header = () => {
      doc.rect(L, y, W, 24).fill(FILL);
      let x = L;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED);
      for (const c of COLS) {
        doc.text(c.h.toUpperCase(), x + 8, y + 8, { width: c.w - 12 });
        x += c.w;
      }
      y += 24;
    };
    header();
    for (const r of cls.rows) {
      if (y + 30 > doc.page.height - 70) {
        doc.addPage();
        y = 48;
        header();
      }
      if (r.holiday) {
        doc.font('Helvetica-Oblique').fontSize(10).fillColor(MUTED);
        doc.text(dayMonth(r.date), L + 8, y + 9, { width: COLS[0]?.w ?? 100 });
        doc.text(weekday(r.date), L + 118, y + 9, { width: 82 });
        doc.text(`Holiday: ${r.holiday}`, L + 208, y + 9, { width: 280, ellipsis: true });
      } else {
        const t = r.startTime && r.endTime ? `${r.startTime} – ${r.endTime}` : '';
        const cells = [
          dayMonth(r.date),
          weekday(r.date),
          r.subject ?? '',
          t,
          FORMAT[r.format ?? ''] ?? '',
        ];
        let x = L;
        cells.forEach((v, i) => {
          const c = COLS[i];
          if (!c) return;
          doc
            .font(i === 2 ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(10)
            .fillColor(INK)
            .text(v, x + 8, y + 9, { width: c.w - 12, height: 14, ellipsis: true });
          x += c.w;
        });
      }
      y += 30;
      doc
        .moveTo(L, y)
        .lineTo(L + W, y)
        .lineWidth(0.5)
        .strokeColor(RULE)
        .stroke();
    }
  }
  if (classes.length === 0) doc.addPage();
  doc.end();
  return done;
}
