import PDFDocument from 'pdfkit';

/** What the school prints at the top and bottom of every copy. */
export interface VoucherSchool {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  brandColor: string | null;
  logo: Buffer | null;
}

/** Where to pay (org_payment_details): a bank account, or a note such as "cash at the office". */
export type VoucherPayment =
  | {
      kind: 'bank';
      bankName: string;
      branchName: string | null;
      branchCode: string | null;
      accountTitle: string | null;
      accountNo: string | null;
      iban: string | null;
    }
  | { kind: 'note'; note: string };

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
  /** null when the organization has set none: no bank lines, pay at the office. */
  payment: VoucherPayment | null;
}

const COPIES = ['Bank Copy', 'Accounts Copy', 'Student Copy'];
/** No bank involved (fees taken by hand): the first copy stays at the office. */
const copyName = (v: VoucherDoc, i: number) =>
  i === 0 && v.payment?.kind !== 'bank' ? 'Office Copy' : (COPIES[i] as string);
const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#9aa5ad';
const FILL = '#f1f3f5';
const MAX_LINES = 9;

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

/**
 * A4 landscape, one page per voucher: Bank, Accounts and Student copies side by side, each a
 * plain bordered form (school and bank on top, student box, fee table, amount in words, stamp
 * and notes), with dashed cut lines between them.
 */
export function renderVouchers(school: VoucherSchool, vouchers: VoucherDoc[]): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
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
    const CW = doc.page.width / 3;
    for (let i = 0; i < 3; i++) {
      try {
        copy(doc, school, v, copyName(v, i), i * CW, CW, brand, logo);
      } catch {
        // A logo pdfkit cannot read must never stop the voucher: print without it.
        if (!logo) throw new Error('voucher layout failed');
        logo = null;
        copy(doc, school, v, copyName(v, i), i * CW, CW, brand, null);
      }
    }
    const H = doc.page.height;
    for (const x of [CW, 2 * CW]) {
      doc
        .save()
        .moveTo(x, 10)
        .lineTo(x, H - 10)
        .dash(4, { space: 3 })
        .lineWidth(0.6)
        .strokeColor(MUTED)
        .stroke()
        .restore();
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
  left: number,
  CW: number,
  brand: string,
  logo: Buffer | null,
) {
  const H = doc.page.height;
  const x0 = left + 12;
  const W = CW - 24;
  const box = (y: number, h: number) =>
    doc.rect(x0, y, W, h).lineWidth(0.7).strokeColor(RULE).stroke();
  const hline = (y: number) =>
    doc
      .moveTo(x0, y)
      .lineTo(x0 + W, y)
      .lineWidth(0.5)
      .strokeColor(RULE)
      .stroke();
  /** Bold "Label:" followed by the value, cut to fit `w`. */
  const kv = (k: string, val: string | null, x: number, y: number, w: number, size = 7.8) => {
    doc.font('Helvetica-Bold').fontSize(size).fillColor(INK);
    const lw = doc.widthOfString(`${k} `);
    doc.text(`${k} `, x, y, { lineBreak: false });
    doc.font('Helvetica').text(val || '—', x + lw, y, {
      width: Math.max(w - lw, 10),
      lineBreak: false,
      ellipsis: true,
    });
  };
  const centre = (t: string, y: number, font: string, size: number, color = INK, x = x0, w = W) => {
    doc.font(font).fontSize(size).fillColor(color);
    doc.text(t, x, y, { width: w, align: 'center', lineBreak: false, ellipsis: true });
    return y + size + 2.4;
  };

  // Header: copy name, logo, school, bank and due date.
  let y = 14;
  const top = y;
  doc.rect(x0, y, W, 16).fill(FILL);
  centre(label, y + 4.5, 'Helvetica-Bold', 8.5, brand);
  y += 22;
  const lx = x0 + 6;
  if (logo) doc.image(logo, lx, y, { fit: [40, 40], align: 'center', valign: 'center' });
  const tx = logo ? x0 + 50 : x0 + 6;
  const tw = x0 + W - 6 - tx;
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK);
  doc.text(school.name, tx, y, { width: tw, align: 'center', height: 24, ellipsis: true });
  y = doc.y + 1;
  const contact = [school.address, school.phone].filter(Boolean).join(' · ');
  if (contact) {
    doc.font('Helvetica').fontSize(6.6).fillColor(MUTED);
    doc.text(contact, tx, y, { width: tw, align: 'center', height: 16, ellipsis: true });
    y = doc.y + 2;
  }
  y = centre('Student Fee Voucher', y + 1, 'Helvetica-Bold', 8.5, INK, tx, tw);
  y = Math.max(y, top + 22 + 42) + 4;
  const b = v.payment?.kind === 'bank' ? v.payment : null;
  if (b) {
    y = centre(b.bankName, y, 'Helvetica-Bold', 7.8);
    const branch = [b.branchName, b.branchCode && `(${b.branchCode})`].filter(Boolean).join(' ');
    if (branch) y = centre(`Branch: ${branch}`, y, 'Helvetica', 7.4);
    if (b.accountTitle) y = centre(`A/c Title: ${b.accountTitle}`, y, 'Helvetica', 7.4);
    if (b.accountNo) y = centre(`A/c No: ${b.accountNo}`, y, 'Helvetica', 7.4);
    if (b.iban) y = centre(`IBAN: ${b.iban}`, y, 'Helvetica', 7.4);
  } else if (v.payment?.kind === 'note') {
    // Fees taken by hand: the Super Admin's note takes the bank's place.
    y = centre('How to pay', y, 'Helvetica-Bold', 7.8);
    doc.font('Helvetica').fontSize(7.4).fillColor(INK);
    doc.text(v.payment.note, x0 + 8, y, {
      width: W - 16,
      align: 'center',
      height: 44,
      ellipsis: true,
    });
    y = doc.y + 2;
  }
  y = centre(`Due Date: ${fmtDate(v.dueOn)}`, y + 2, 'Helvetica-Bold', 8.2);
  y += 3;
  box(top, y - top);
  y += 6;

  // Student.
  const st = v.student;
  const sTop = y;
  const half = W / 2;
  const rows: [string, string | null, string?, string?][] = [
    ['Student ID:', st.admissionNo, 'Voucher No.', String(v.voucherNo)],
    ['Name:', st.name],
    ['Father / Guardian:', st.guardian],
    [
      'Class:',
      [st.className, st.sectionName].filter(Boolean).join(' – ') || null,
      'Roll No:',
      st.rollNo ?? '—',
    ],
  ];
  rows.forEach(([k, val, k2, val2], i) => {
    const ry = y + 5;
    if (k2) {
      kv(k, val, x0 + 6, ry, half - 10);
      kv(k2, val2 ?? null, x0 + half + 4, ry, half - 10);
    } else kv(k, val, x0 + 6, ry, W - 12);
    y += 19;
    if (i < rows.length - 1) hline(y);
  });
  box(sTop, y - sTop);
  y += 6;

  // Fee table: #, particulars, amount, with a full grid.
  const c1 = 18;
  const c3 = 74;
  const tTop = y;
  const cell = (
    t: string,
    x: number,
    w: number,
    ry: number,
    opt: { bold?: boolean; align?: 'left' | 'right' | 'center' } = {},
  ) => {
    doc
      .font(opt.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(8)
      .fillColor(INK);
    doc.text(t, x + 4, ry + 5, {
      width: w - 8,
      align: opt.align ?? 'left',
      lineBreak: false,
      ellipsis: true,
    });
  };
  const RH = 17;
  doc.rect(x0, y, W, RH).fill(FILL);
  cell('#', x0, c1, y, { bold: true, align: 'center' });
  cell('Particulars', x0 + c1, W - c1 - c3, y, { bold: true });
  cell('Amount', x0 + W - c3, c3, y, { bold: true, align: 'right' });
  y += RH;
  hline(y);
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
  lines.forEach(([desc, amount], i) => {
    cell(String(i + 1), x0, c1, y, { align: 'center' });
    cell(desc, x0 + c1, W - c1 - c3, y);
    cell(money(amount), x0 + W - c3, c3, y, { align: 'right' });
    y += RH;
    hline(y);
  });
  const linesEnd = y;
  const total = (k: string, minor: number, strong = false) => {
    if (strong) doc.rect(x0, y, W, RH).fill(FILL);
    cell(k, x0, W - c3, y, { bold: true, align: 'center' });
    cell(money(minor), x0 + W - c3, c3, y, { bold: true, align: 'right' });
    y += RH;
    hline(y);
  };
  const paid = v.paidMinor > 0;
  const payable = paid ? v.balanceMinor : v.totalMinor;
  if (paid) {
    total('Total', v.totalMinor);
    total('Received', v.paidMinor);
  }
  total(paid ? 'Balance payable' : 'Total', payable, true);
  doc.lineWidth(0.5).strokeColor(RULE);
  doc
    .moveTo(x0 + c1, tTop)
    .lineTo(x0 + c1, linesEnd)
    .stroke();
  doc
    .moveTo(x0 + W - c3, tTop)
    .lineTo(x0 + W - c3, y)
    .stroke();
  box(tTop, y - tTop);
  y += 6;

  // Amount in words.
  doc.font('Helvetica-Bold').fontSize(7.6).fillColor(INK);
  doc.text('Amount in Words: ', x0, y, { width: W, continued: true });
  doc.font('Helvetica').text(rupeesInWords(payable), { height: 20, ellipsis: true });
  y = doc.y + 2;
  kv('Issue Date:', fmtDate(v.issuedOn), x0, y, W);
  y += 14;

  // Issued by / bank stamp, then the notes, down to the foot of the page.
  const nTop = y;
  const bottom = H - 14;
  kv('Issued By:', 'Edura', x0 + 6, y + 6, half - 10);
  doc.font('Helvetica-Bold').fontSize(7.8).fillColor(INK);
  doc.text(b ? 'Bank Stamp & Sign' : 'Received By (Stamp & Sign)', x0 + half, y + 6, {
    width: half - 6,
    align: 'right',
    lineBreak: false,
  });
  y += 58;
  const notes = [
    ...(v.lateRule ? [`After the due date: ${v.lateRule}.`] : []),
    b
      ? 'Pay by the due date at the bank above or at the school office.'
      : v.payment
        ? 'Pay by the due date as shown above.'
        : 'Pay by the due date at the school office.',
    'Quote the voucher number when you pay.',
    'Keep the stamped Student Copy safe and show it to the office when asked.',
    ...(school.email || school.phone
      ? [`Questions about this voucher: ${[school.email, school.phone].filter(Boolean).join(', ')}`]
      : []),
  ];
  doc
    .font('Helvetica-Bold')
    .fontSize(7.6)
    .fillColor(INK)
    .text('Note:', x0 + 6, y);
  y += 11;
  doc.font('Helvetica').fontSize(7).fillColor(INK);
  for (const n of notes) {
    if (y + 9 > bottom - 4) break;
    doc.text('•', x0 + 10, y, { lineBreak: false });
    doc.text(n, x0 + 20, y, { width: W - 28, height: bottom - 4 - y, ellipsis: true });
    y = doc.y + 2;
  }
  box(nTop, Math.min(y + 6, bottom) - nTop);
}
