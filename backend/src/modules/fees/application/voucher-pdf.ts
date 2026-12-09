import PDFDocument from 'pdfkit';

/** What the school prints at the top and bottom of every copy. */
export interface VoucherSchool {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  brandColor: string | null;
  logo: Buffer | null;
  bank: {
    name: string | null;
    title: string | null;
    accountNo: string | null;
    iban: string | null;
  };
}

/** One voucher as printed: the amounts are minor units (paisa). */
export interface VoucherDoc {
  voucherNo: number;
  issuedOn: string;
  dueOn: string;
  student: {
    name: string;
    guardian: string | null;
    className: string | null;
    sectionName: string | null;
    rollNo: string | null;
    admissionNo: string | null;
  };
  lines: [string, number][];
  totalMinor: number;
  paidMinor: number;
  balanceMinor: number;
  lateRule: string | null;
}

const COPIES = ['STUDENT COPY', 'OFFICE COPY', 'BANK COPY'];
const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#c9d1d6';
const MAX_LINES = 6;

export const money = (minor: number) =>
  `${minor < 0 ? '– ' : ''}PKR ${(Math.abs(minor) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const fmtDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

const ONES = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const below100 = (n: number) =>
  n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`;
const below1000 = (n: number) =>
  [n >= 100 ? `${ONES[Math.floor(n / 100)]} hundred` : '', n % 100 ? below100(n % 100) : '']
    .filter(Boolean)
    .join(' ');

/** Whole number in words the Pakistani way: crore, lakh, thousand. */
export function numberInWords(n: number): string {
  if (n === 0) return 'zero';
  const parts: string[] = [];
  for (const [size, name] of [
    [10_000_000, 'crore'],
    [100_000, 'lakh'],
    [1_000, 'thousand'],
  ] as const) {
    if (n >= size) {
      parts.push(`${numberInWords(Math.floor(n / size))} ${name}`);
      n %= size;
    }
  }
  if (n) parts.push(below1000(n));
  return parts.join(' ');
}

/** "Rupees three thousand one hundred ninety-nine only" (paisa added when there are any). */
export function rupeesInWords(minor: number): string {
  const rupees = Math.floor(minor / 100);
  const paisa = minor % 100;
  const text = `Rupees ${numberInWords(rupees)}${paisa ? ` and ${numberInWords(paisa)} paisa` : ''} only`;
  return text;
}

/** A4 portrait, one page per voucher, three identical copies separated by cut lines. */
export function renderVouchers(school: VoucherSchool, vouchers: VoucherDoc[]): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    autoFirstPage: false,
    info: {
      Title: vouchers.length === 1 ? `Fee voucher ${vouchers[0]?.voucherNo}` : 'Fee vouchers',
      Producer: 'Edura',
      Creator: 'Edura',
    },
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
  let logo = school.logo;
  for (const v of vouchers) {
    doc.addPage();
    const H = doc.page.height / 3;
    for (let i = 0; i < 3; i++) {
      try {
        copy(doc, school, v, COPIES[i] as string, i * H, H, brand, logo);
      } catch {
        // A logo pdfkit cannot read must never stop the voucher: print without it.
        if (!logo) throw new Error('voucher layout failed');
        logo = null;
        copy(doc, school, v, COPIES[i] as string, i * H, H, brand, null);
      }
    }
    for (const y of [H, 2 * H]) {
      doc
        .save()
        .moveTo(18, y)
        .lineTo(doc.page.width - 18, y)
        .dash(4, { space: 3 })
        .lineWidth(0.6)
        .strokeColor(MUTED)
        .stroke()
        .restore();
      const label = 'cut here';
      doc.font('Helvetica').fontSize(6.5);
      const w = doc.widthOfString(label) + 10;
      const x = (doc.page.width - w) / 2;
      doc.rect(x, y - 4, w, 8).fill('#ffffff');
      doc.fillColor(MUTED).text(label, x, y - 3, { width: w, align: 'center', lineBreak: false });
    }
  }
  doc.end();
  return done;
}

function copy(
  doc: PDFKit.PDFDocument,
  school: VoucherSchool,
  v: VoucherDoc,
  label: string,
  top: number,
  H: number,
  brand: string,
  logo: Buffer | null,
) {
  const x0 = 28;
  const W = doc.page.width - 56;
  const y0 = top + 16;

  // Header: logo and school on the left, copy and voucher number on the right.
  let tx = x0;
  if (logo) {
    doc.image(logo, x0, y0, { fit: [40, 40], valign: 'center' });
    tx = x0 + 48;
  }
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(12.5);
  doc.text(school.name, tx, y0 + 2, { width: 330, lineBreak: false, ellipsis: true });
  const contact = [school.address, school.phone, school.email].filter(Boolean).join('  ·  ');
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
  doc.text(contact, tx, y0 + 18, { width: 330, height: 20, ellipsis: true });

  const bw = 112;
  doc.roundedRect(x0 + W - bw, y0, bw, 15, 3).fill(brand);
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
  doc.text(label, x0 + W - bw, y0 + 4, {
    width: bw,
    align: 'center',
    lineBreak: false,
    characterSpacing: 0.6,
  });
  doc.font('Helvetica').fontSize(7).fillColor(MUTED);
  doc.text('Voucher No.', x0 + W - 160, y0 + 21, { width: 160, align: 'right', lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(14).fillColor(INK);
  doc.text(String(v.voucherNo), x0 + W - 160, y0 + 29, {
    width: 160,
    align: 'right',
    lineBreak: false,
  });

  const bodyY = y0 + 50;
  doc
    .moveTo(x0, bodyY - 5)
    .lineTo(x0 + W, bodyY - 5)
    .lineWidth(0.8)
    .strokeColor(brand)
    .stroke();

  // Left column: who and when, then where to pay.
  const LW = 250;
  const cls = [v.student.className, v.student.sectionName].filter(Boolean).join(' – ');
  let y = bodyY + 2;
  const row = (k: string, val: string | null, bold = false) => {
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(k, x0, y, { width: 82, lineBreak: false });
    doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(8)
      .fillColor(INK);
    doc.text(val || '—', x0 + 84, y - 0.5, { width: LW - 84, lineBreak: false, ellipsis: true });
    y += 12;
  };
  row('Student', v.student.name, true);
  row('Father / Guardian', v.student.guardian);
  row('Class', cls || null);
  row('Roll No.', v.student.rollNo);
  row('Admission No.', v.student.admissionNo);
  row('Issue date', fmtDate(v.issuedOn));
  row('Due date', fmtDate(v.dueOn), true);

  const b = school.bank;
  if (b.name || b.title || b.accountNo || b.iban) {
    y += 6;
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor(brand)
      .text('PAY AT THE BANK', x0, y, { lineBreak: false, characterSpacing: 0.4 });
    y += 11;
    row('Bank', b.name);
    row('Account title', b.title);
    row('Account No.', b.accountNo);
    if (b.iban) row('IBAN', b.iban);
  }

  // Right column: what is charged, the total in figures and words, the late-fee rule.
  const rx = x0 + LW + 22;
  const RW = W - LW - 22;
  let ry = bodyY;
  doc.rect(rx, ry, RW, 14).fill('#eef2f0');
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(INK);
  doc.text('Description', rx + 6, ry + 4, { width: RW - 100, lineBreak: false });
  doc.text('Amount', rx + RW - 96, ry + 4, { width: 90, align: 'right', lineBreak: false });
  ry += 17;
  const lines =
    v.lines.length > MAX_LINES
      ? [
          ...v.lines.slice(0, MAX_LINES - 1),
          [
            `Other charges (${v.lines.length - MAX_LINES + 1})`,
            v.lines.slice(MAX_LINES - 1).reduce((n, [, a]) => n + a, 0),
          ] as [string, number],
        ]
      : v.lines;
  for (const [desc, amount] of lines) {
    doc.font('Helvetica').fontSize(8).fillColor(INK);
    doc.text(desc, rx + 6, ry, { width: RW - 106, lineBreak: false, ellipsis: true });
    doc.text(money(amount), rx + RW - 96, ry, { width: 90, align: 'right', lineBreak: false });
    ry += 12;
  }
  doc
    .moveTo(rx, ry + 1)
    .lineTo(rx + RW, ry + 1)
    .lineWidth(0.6)
    .strokeColor(RULE)
    .stroke();
  ry += 5;
  const total = (k: string, minor: number, strong: boolean) => {
    doc
      .font(strong ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(strong ? 9.5 : 8)
      .fillColor(strong ? brand : INK);
    doc.text(k, rx + 6, ry, { width: RW - 106, lineBreak: false });
    doc.text(money(minor), rx + RW - 116, ry, { width: 110, align: 'right', lineBreak: false });
    ry += strong ? 14 : 12;
  };
  const payable = v.paidMinor > 0 ? v.balanceMinor : v.totalMinor;
  if (v.paidMinor > 0) {
    total('Total', v.totalMinor, false);
    total('Received', v.paidMinor, false);
    total('Balance payable', v.balanceMinor, true);
  } else {
    total('Total payable', v.totalMinor, true);
  }
  doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(INK);
  doc.text(rupeesInWords(payable), rx + 6, ry, { width: RW - 12, height: 20, ellipsis: true });
  ry = doc.y + 4;
  if (v.lateRule) {
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
    doc.text(`After the due date: ${v.lateRule}`, rx + 6, ry, {
      width: RW - 12,
      height: 18,
      ellipsis: true,
    });
  }

  // Signatures at the foot of the copy.
  const sy = top + H - 34;
  doc.lineWidth(0.6).strokeColor(INK);
  doc
    .moveTo(x0, sy)
    .lineTo(x0 + 150, sy)
    .stroke();
  doc
    .moveTo(x0 + W - 150, sy)
    .lineTo(x0 + W, sy)
    .stroke();
  doc.font('Helvetica').fontSize(7).fillColor(MUTED);
  doc.text('Cashier / Officer signature', x0, sy + 3, { width: 150, lineBreak: false });
  doc.text('Bank stamp and date', x0 + W - 150, sy + 3, {
    width: 150,
    align: 'right',
    lineBreak: false,
  });
}
