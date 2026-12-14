import PDFDocument from 'pdfkit';
import { money, rupeesInWords, type VoucherSchool } from './voucher-pdf.js';

export interface ReceiptDoc {
  receiptNo: number;
  receivedOn: string;
  method: string;
  reference: string | null;
  source: string;
  receivedBy: string;
  student: {
    name: string;
    className: string | null;
    sectionName: string | null;
    rollNo: string | null;
    admissionNo: string | null;
    guardian: string | null;
  };
  /** Voucher number, title, amount received now, balance still due on that voucher. */
  lines: { voucherNo: number; title: string; amountMinor: number; balanceMinor: number }[];
  totalMinor: number;
}

const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#9aa5ad';
const FILL = '#f1f3f5';
const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_wallet: 'Mobile wallet',
  cheque: 'Cheque',
  online: 'Online payment',
  other: 'Other',
};
const day = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** One A4 page: the organization on top, who paid what for which vouchers, the total in words, who received it. */
export function renderReceipt(school: VoucherSchool, r: ReceiptDoc): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    info: { Title: `Fee receipt ${r.receiptNo}`, Producer: 'Edura', Creator: 'Edura' },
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
  const W = doc.page.width - 96;
  let y = 48;
  if (school.logo) {
    try {
      doc.image(school.logo, L, y, { fit: [56, 56] });
    } catch {
      // A logo pdfkit cannot read must never stop the receipt.
    }
  }
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor(INK)
    .text(school.name, L + 68, y + 2, { width: W - 68, height: 22, ellipsis: true });
  doc.font('Helvetica').fontSize(9).fillColor(MUTED);
  const contact = [school.address, school.phone, school.email].filter(Boolean).join(' · ');
  if (contact) doc.text(contact, L + 68, y + 26, { width: W - 68, height: 24, ellipsis: true });
  y = 118;
  doc.rect(L, y, W, 26).fill(FILL);
  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor(brand)
    .text('FEE RECEIPT', L + 10, y + 7, { lineBreak: false });
  doc
    .fillColor(INK)
    .text(`No. ${r.receiptNo}`, L, y + 7, { width: W - 10, align: 'right', lineBreak: false });
  y += 40;

  const kv = (k: string, v: string | null, x: number, yy: number, w: number) => {
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK);
    const kw = doc.widthOfString(`${k} `);
    doc.text(`${k} `, x, yy, { lineBreak: false });
    doc
      .font('Helvetica')
      .text(v || '-', x + kw, yy, { width: w - kw, lineBreak: false, ellipsis: true });
  };
  const cls = [r.student.className, r.student.sectionName].filter(Boolean).join(' · ');
  kv('Student:', r.student.name, L, y, W / 2);
  kv('Date:', day(r.receivedOn), L + W / 2, y, W / 2);
  y += 16;
  kv('Class:', cls || null, L, y, W / 2);
  kv(
    'Method:',
    `${METHOD[r.method] ?? r.method}${r.reference ? ` (${r.reference})` : ''}`,
    L + W / 2,
    y,
    W / 2,
  );
  y += 16;
  kv(
    'Roll / Admission:',
    [r.student.rollNo, r.student.admissionNo].filter(Boolean).join(' / ') || null,
    L,
    y,
    W / 2,
  );
  kv('Received by:', r.source === 'online' ? 'Online payment' : r.receivedBy, L + W / 2, y, W / 2);
  y += 16;
  kv('Guardian:', r.student.guardian, L, y, W);
  y += 30;

  const cNo = 70;
  const cAmt = 100;
  const cBal = 100;
  doc.rect(L, y, W, 20).fill(FILL);
  doc.font('Helvetica-Bold').fontSize(9).fillColor(INK);
  doc.text('Voucher', L + 8, y + 6, { lineBreak: false });
  doc.text('For', L + cNo + 8, y + 6, { lineBreak: false });
  doc.text('Received', L + W - cAmt - cBal, y + 6, {
    width: cAmt - 8,
    align: 'right',
    lineBreak: false,
  });
  doc.text('Still due', L + W - cBal, y + 6, { width: cBal - 8, align: 'right', lineBreak: false });
  y += 20;
  doc.font('Helvetica').fontSize(9.5).fillColor(INK);
  for (const l of r.lines) {
    if (y > doc.page.height - 180) break;
    doc.text(String(l.voucherNo), L + 8, y + 6, { lineBreak: false });
    doc.text(l.title, L + cNo + 8, y + 6, {
      width: W - cNo - cAmt - cBal - 12,
      lineBreak: false,
      ellipsis: true,
    });
    doc.text(money(l.amountMinor), L + W - cAmt - cBal, y + 6, {
      width: cAmt - 8,
      align: 'right',
      lineBreak: false,
    });
    doc.text(money(l.balanceMinor), L + W - cBal, y + 6, {
      width: cBal - 8,
      align: 'right',
      lineBreak: false,
    });
    y += 22;
    doc
      .moveTo(L, y)
      .lineTo(L + W, y)
      .lineWidth(0.4)
      .strokeColor(RULE)
      .stroke();
  }
  y += 6;
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK);
  doc.text('Total received', L + 8, y + 4, { lineBreak: false });
  doc.text(money(r.totalMinor), L + W - cAmt - cBal, y + 4, {
    width: cAmt - 8,
    align: 'right',
    lineBreak: false,
  });
  y += 30;
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .text('Amount in words: ', L, y, { width: W, continued: true });
  doc.font('Helvetica').text(rupeesInWords(r.totalMinor));
  y = doc.y + 40;
  doc
    .moveTo(L + W - 170, y)
    .lineTo(L + W, y)
    .lineWidth(0.6)
    .strokeColor(INK)
    .stroke();
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor(MUTED)
    .text('Authorised signature and stamp', L + W - 170, y + 3, { width: 170, align: 'right' });
  doc
    .fontSize(8)
    .text(
      'This receipt was produced by Edura and is valid without a signature when it carries its number.',
      L,
      doc.page.height - 72,
      {
        width: W,
        align: 'center',
      },
    );
  doc.end();
  return done;
}
