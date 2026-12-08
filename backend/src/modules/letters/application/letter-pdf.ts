import PDFDocument from 'pdfkit';

/** The school's letterhead. */
export interface LetterSchool {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  brandColor: string | null;
  logo: Buffer | null;
}

/** One letter as printed; `issuedOn` and `serial` are already formatted. */
export interface LetterDoc {
  title: string;
  body: string;
  serial: string;
  issuedOn: string;
  revoked: boolean;
}

const INK = '#1f2933';
const MUTED = '#5f6b76';
const RULE = '#c9d1d6';
const M = 56;

/** A4 portrait, one page per letter: letterhead, date and serial, title, body, signature line. */
export function renderLetters(school: LetterSchool, letters: LetterDoc[]): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: M,
    autoFirstPage: false,
    info: {
      Title: letters.length === 1 ? (letters[0]?.title ?? 'Letter') : 'Letters',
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
  for (const l of letters) {
    doc.addPage();
    const W = doc.page.width - 2 * M;
    // The logo is drawn first, so a picture pdfkit cannot read costs only the logo, never the letter.
    let tx = M;
    if (logo) {
      try {
        doc.image(logo, M, M, { fit: [60, 60], valign: 'center' });
        tx = M + 72;
      } catch {
        logo = null;
      }
    }
    doc.fillColor(brand).font('Helvetica-Bold').fontSize(18);
    doc.text(school.name, tx, M + 4, { width: W - (tx - M), lineBreak: false, ellipsis: true });
    const contact = [school.address, school.phone, school.email].filter(Boolean).join('  ·  ');
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    doc.text(contact, tx, M + 30, { width: W - (tx - M), height: 24, ellipsis: true });
    const ruleY = M + 72;
    doc
      .moveTo(M, ruleY)
      .lineTo(M + W, ruleY)
      .lineWidth(0.8)
      .strokeColor(RULE)
      .stroke();

    doc.font('Helvetica').fontSize(10).fillColor(INK);
    doc.text(`Date: ${l.issuedOn}`, M, ruleY + 16, { width: W / 2, lineBreak: false });
    doc.text(`No: ${l.serial}`, M + W / 2, ruleY + 16, {
      width: W / 2,
      align: 'right',
      lineBreak: false,
    });
    doc.font('Helvetica-Bold').fontSize(16);
    doc.text(l.title, M, ruleY + 56, { width: W, align: 'center', underline: true });

    doc.font('Helvetica').fontSize(11.5).fillColor(INK);
    doc.moveDown(1.5);
    for (const p of l.body.split('\n\n')) {
      doc.text(p, M, doc.y, { width: W, align: 'justify', lineGap: 4 });
      doc.moveDown(0.8);
    }

    // Signature line at the foot of the page, or on a new page when the text runs that far.
    const footY = doc.page.height - M - 70;
    if (doc.y > footY - 20) doc.addPage();
    const sx = M + W - 160;
    doc
      .moveTo(sx, footY)
      .lineTo(sx + 160, footY)
      .lineWidth(0.8)
      .strokeColor(INK)
      .stroke();
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    doc.text('Principal / Head of Institution', sx, footY + 5, {
      width: 160,
      align: 'center',
      lineBreak: false,
    });

    if (l.revoked) {
      const cx = doc.page.width / 2;
      const cy = doc.page.height / 2;
      doc.save().rotate(-35, { origin: [cx, cy] });
      doc.fillColor('#d64545').opacity(0.2).font('Helvetica-Bold').fontSize(60);
      doc.text('REVOKED', 0, cy - 30, { width: doc.page.width, align: 'center', lineBreak: false });
      doc.restore();
    }
  }
  doc.end();
  return done;
}

export const renderLetter = (school: LetterSchool, l: LetterDoc) => renderLetters(school, [l]);
