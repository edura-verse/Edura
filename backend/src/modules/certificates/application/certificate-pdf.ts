import PDFDocument from 'pdfkit';

type Doc = PDFKit.PDFDocument;

/** Built-in looks: 10 layouts x 5 palettes = 50 templates, key `<layout>-<palette>`. */
export const LAYOUTS = [
  'classic',
  'ornate',
  'ribbon',
  'band',
  'minimal',
  'seal',
  'diploma',
  'stars',
  'sports',
  'geometric',
] as const;
export type Layout = (typeof LAYOUTS)[number];

interface Palette {
  name: string;
  main: string;
  accent: string;
  soft: string;
}
export const PALETTES: Record<string, Palette> = {
  navy: { name: 'Navy', main: '#1f3a68', accent: '#c9a227', soft: '#e8edf6' },
  emerald: { name: 'Emerald', main: '#1e5b45', accent: '#c9a227', soft: '#e6f1ec' },
  maroon: { name: 'Maroon', main: '#6e1f2c', accent: '#c9a227', soft: '#f5e8ea' },
  gold: { name: 'Gold', main: '#8a6a12', accent: '#3b2f14', soft: '#f8f1dc' },
  slate: { name: 'Slate', main: '#334155', accent: '#0f766e', soft: '#eef1f5' },
};

const LAYOUT_NAMES: Record<Layout, string> = {
  classic: 'Classic',
  ornate: 'Ornate',
  ribbon: 'Ribbon',
  band: 'Modern band',
  minimal: 'Minimal',
  seal: 'Seal',
  diploma: 'Diploma',
  stars: 'Stars',
  sports: 'Sports',
  geometric: 'Geometric',
};
const PORTRAIT: Layout[] = ['seal', 'diploma'];

export interface Template {
  key: string;
  name: string;
  layout: Layout;
  palette: string;
  orientation: 'landscape' | 'portrait';
}
export const TEMPLATES: Template[] = LAYOUTS.flatMap((layout) =>
  Object.entries(PALETTES).map(([palette, p]) => ({
    key: `${layout}-${palette}`,
    name: `${LAYOUT_NAMES[layout]} · ${p.name}`,
    layout,
    palette,
    orientation: PORTRAIT.includes(layout) ? ('portrait' as const) : ('landscape' as const),
  })),
);
export const templateByKey = (key: string) => TEMPLATES.find((t) => t.key === key);

export const FIELD_KEYS = ['name', 'title', 'body', 'date', 'serial', 'signature'] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
/** x, y: percent of the page; the text is centred on that point. */
export interface Field {
  x: number;
  y: number;
  size: number;
  color: string;
}
export type Fields = { name: Field } & Partial<Record<Exclude<FieldKey, 'name'>, Field | null>>;

export interface CertText {
  school: string;
  student: string;
  title: string;
  body: string | null;
  /** Already formatted, e.g. "8 December 2026". */
  date: string;
  serial: string;
}

export type Look =
  | { template: Template; logo: Buffer | null }
  | {
      design: {
        background: Buffer;
        orientation: 'landscape' | 'portrait';
        fields: Fields;
      };
    };

/** One page per certificate, A4. */
export function renderCertificates(pages: { text: CertText; look: Look }[]): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    autoFirstPage: false,
    info: {
      Title: pages.length === 1 ? `Certificate ${pages[0]?.text.serial}` : 'Certificates',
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
  for (const { text, look } of pages) {
    if ('design' in look) {
      doc.addPage({ layout: look.design.orientation });
      designPage(doc, text, look.design);
    } else {
      doc.addPage({ layout: look.template.orientation });
      templatePage(doc, text, look.template, look.logo);
    }
  }
  doc.end();
  return done;
}

// ── Uploaded designs ────────────────────────────────────────────────────────

function designPage(doc: Doc, t: CertText, d: { background: Buffer; fields: Fields }) {
  const W = doc.page.width;
  const H = doc.page.height;
  try {
    doc.image(d.background, 0, 0, { width: W, height: H });
  } catch {
    // An image pdfkit cannot read never stops the certificate: the text still prints.
  }
  const values: Record<FieldKey, string | null> = {
    name: t.student,
    title: t.title,
    body: t.body,
    date: t.date,
    serial: `Serial ${t.serial}`,
    signature: 'Signature',
  };
  for (const k of FIELD_KEYS) {
    const f = d.fields[k];
    const v = values[k];
    if (!f || !v) continue;
    const font = k === 'name' ? 'Times-BoldItalic' : k === 'title' ? 'Times-Bold' : 'Helvetica';
    const cx = (f.x / 100) * W;
    const cy = (f.y / 100) * H;
    if (k === 'signature') {
      doc
        .moveTo(cx - 80, cy - f.size)
        .lineTo(cx + 80, cy - f.size)
        .lineWidth(0.8)
        .strokeColor(f.color)
        .stroke();
    }
    const width = k === 'body' ? W * 0.7 : W * 0.9;
    const size = k === 'body' ? f.size : fit(doc, font, v, f.size, width);
    doc.font(font).fontSize(size).fillColor(f.color);
    const h = doc.heightOfString(v, { width, align: 'center' });
    doc.text(v, cx - width / 2, cy - h / 2, { width, align: 'center' });
  }
}

/** Largest size (at most `max`) at which one line of `s` fits in `width`. */
function fit(doc: Doc, font: string, s: string, max: number, width: number) {
  doc.font(font).fontSize(max);
  const w = doc.widthOfString(s);
  return w <= width ? max : Math.max(8, (max * width) / w);
}

// ── Built-in templates ──────────────────────────────────────────────────────

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function templatePage(doc: Doc, t: CertText, tpl: Template, logo: Buffer | null) {
  const p = PALETTES[tpl.palette] as Palette;
  const W = doc.page.width;
  const H = doc.page.height;
  const area = DECOR[tpl.layout](doc, W, H, p);
  content(doc, t, area, p, tpl.layout, logo);
}

/** Room kept free above the footer for a layout's own art (the seal, the laurel). */
const RESERVE: Partial<Record<Layout, number>> = { seal: 120, sports: 70 };

/** The words, centred top to bottom in `a`, with the footer pinned to its bottom. Same order on every template. */
function content(doc: Doc, t: CertText, a: Box, p: Palette, layout: Layout, logo: Buffer | null) {
  const cx = a.x + a.w / 2;
  const serif = layout !== 'band' && layout !== 'minimal' && layout !== 'stars';
  const titleFont = serif ? 'Times-Bold' : 'Helvetica-Bold';
  const nameColor = p.accent === '#c9a227' ? p.main : p.accent;
  type Item =
    | { s: string; font: string; size: number; color: string; gap: number; w: number }
    | 'rule';
  const items: Item[] = [
    { s: t.school.toUpperCase(), font: 'Helvetica-Bold', size: 13, color: p.main, gap: 16, w: a.w },
    {
      s: t.title,
      font: titleFont,
      size: fit(doc, titleFont, t.title, 40, a.w),
      color: p.main,
      gap: 10,
      w: a.w,
    },
    'rule',
    {
      s: 'This certificate is proudly presented to',
      font: 'Helvetica',
      size: 13,
      color: '#444444',
      gap: 12,
      w: a.w,
    },
    {
      s: t.student,
      font: 'Times-BoldItalic',
      size: fit(doc, 'Times-BoldItalic', t.student, 46, a.w),
      color: nameColor,
      gap: 12,
      w: a.w,
    },
  ];
  if (t.body)
    items.push({ s: t.body, font: 'Helvetica', size: 14, color: '#333333', gap: 0, w: a.w * 0.85 });
  const height = (i: Item) =>
    i === 'rule'
      ? 18
      : doc.font(i.font).fontSize(i.size).heightOfString(i.s, { width: i.w, align: 'center' }) +
        i.gap;
  const logoH = logo ? 60 : 0;
  const total = logoH + items.reduce((n, i) => n + height(i), 0);
  const fy = a.y + a.h - 34;
  const zone = fy - 40 - (RESERVE[layout] ?? 0) - a.y;
  let y = a.y + Math.max(0, (zone - total) / 2);
  if (logo) {
    try {
      doc.image(logo, cx - 26, y, { fit: [52, 52], align: 'center', valign: 'center' });
    } catch {
      // Unreadable logo: print without it.
    }
    y += logoH;
  }
  for (const i of items) {
    const h = height(i);
    if (i === 'rule') {
      doc
        .moveTo(cx - 60, y + 2)
        .lineTo(cx + 60, y + 2)
        .lineWidth(1.5)
        .strokeColor(p.accent)
        .stroke();
    } else {
      doc.font(i.font).fontSize(i.size).fillColor(i.color);
      doc.text(i.s, cx - i.w / 2, y, { width: i.w, align: 'center' });
    }
    y += h;
  }

  // Footer: date and serial on the left, signature on the right.
  const col = Math.min(170, a.w / 3);
  doc.font('Helvetica').fontSize(11).fillColor('#222222');
  doc.text(t.date, a.x + 10, fy - 16, { width: col, align: 'center' });
  doc
    .moveTo(a.x + 10, fy)
    .lineTo(a.x + 10 + col, fy)
    .moveTo(a.x + a.w - 10 - col, fy)
    .lineTo(a.x + a.w - 10, fy)
    .lineWidth(0.8)
    .strokeColor('#555555')
    .stroke();
  doc.font('Helvetica').fontSize(9).fillColor('#555555');
  doc.text('Date', a.x + 10, fy + 4, { width: col, align: 'center' });
  doc.text('Signature', a.x + a.w - 10 - col, fy + 4, { width: col, align: 'center' });
  doc.fontSize(8).fillColor('#777777');
  doc.text(`Serial ${t.serial}`, a.x + 10, fy + 16, { width: col, align: 'center' });
}

const inset = (W: number, H: number, m: number): Box => ({
  x: m,
  y: m,
  w: W - 2 * m,
  h: H - 2 * m,
});

function star(doc: Doc, x: number, y: number, r: number, color: string) {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 ? r * 0.45 : r;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push([x + rr * Math.cos(a), y + rr * Math.sin(a)]);
  }
  doc.polygon(...pts).fill(color);
}

/** Each layout draws its decoration and returns the box the words go in. */
const DECOR: Record<Layout, (doc: Doc, W: number, H: number, p: Palette) => Box> = {
  classic(doc, W, H, p) {
    doc
      .rect(18, 18, W - 36, H - 36)
      .lineWidth(6)
      .strokeColor(p.main)
      .stroke();
    doc
      .rect(30, 30, W - 60, H - 60)
      .lineWidth(1.2)
      .strokeColor(p.accent)
      .stroke();
    return inset(W, H, 70);
  },
  ornate(doc, W, H, p) {
    doc.rect(0, 0, W, H).fill(p.soft);
    doc
      .rect(24, 24, W - 48, H - 48)
      .lineWidth(2)
      .strokeColor(p.main)
      .stroke();
    doc
      .rect(32, 32, W - 64, H - 64)
      .lineWidth(0.8)
      .strokeColor(p.accent)
      .stroke();
    for (const [x, y, sx, sy] of [
      [24, 24, 1, 1],
      [W - 24, 24, -1, 1],
      [24, H - 24, 1, -1],
      [W - 24, H - 24, -1, -1],
    ] as const) {
      doc
        .moveTo(x, y + sy * 70)
        .bezierCurveTo(x + sx * 40, y + sy * 60, x + sx * 60, y + sy * 40, x + sx * 70, y)
        .lineWidth(2)
        .strokeColor(p.accent)
        .stroke();
      doc.circle(x + sx * 22, y + sy * 22, 6).fill(p.main);
    }
    for (const [x, y] of [
      [W / 2, 28],
      [W / 2, H - 28],
    ] as const)
      doc.polygon([x, y - 7], [x + 7, y], [x, y + 7], [x - 7, y]).fill(p.accent);
    return inset(W, H, 80);
  },
  ribbon(doc, W, H, p) {
    doc
      .rect(14, 14, W - 28, H - 28)
      .lineWidth(1)
      .strokeColor(p.main)
      .stroke();
    doc.polygon([0, 0], [200, 0], [0, 200]).fill(p.main);
    doc.polygon([0, 200], [200, 0], [240, 0], [0, 240]).fill(p.accent);
    doc.polygon([W, H], [W - 200, H], [W, H - 200]).fill(p.main);
    doc.polygon([W, H - 200], [W - 200, H], [W - 240, H], [W, H - 240]).fill(p.accent);
    return inset(W, H, 80);
  },
  band(doc, W, H, p) {
    doc.rect(0, 0, 150, H).fill(p.main);
    doc.rect(150, 0, 8, H).fill(p.accent);
    doc
      .circle(75, H / 2, 40)
      .lineWidth(3)
      .strokeColor(p.accent)
      .stroke();
    star(doc, 75, H / 2, 22, p.accent);
    return { x: 190, y: 60, w: W - 230, h: H - 120 };
  },
  minimal(doc, W, H, p) {
    doc
      .rect(40, 40, W - 80, H - 80)
      .lineWidth(0.6)
      .strokeColor(p.main)
      .stroke();
    doc.rect(40, 40, W - 80, 6).fill(p.main);
    return inset(W, H, 80);
  },
  seal(doc, W, H, p) {
    doc
      .rect(20, 20, W - 40, H - 40)
      .lineWidth(3)
      .strokeColor(p.main)
      .stroke();
    doc
      .rect(28, 28, W - 56, H - 56)
      .lineWidth(0.8)
      .strokeColor(p.accent)
      .stroke();
    const sx = W / 2;
    const sy = H - 215;
    for (let i = 0; i < 24; i++) {
      const a = (i * Math.PI) / 12;
      doc
        .moveTo(sx, sy)
        .lineTo(sx + 48 * Math.cos(a), sy + 48 * Math.sin(a))
        .lineWidth(3)
        .strokeColor(p.accent)
        .stroke();
    }
    doc.circle(sx, sy, 38).fill(p.accent);
    doc.circle(sx, sy, 30).lineWidth(1.5).strokeColor('#ffffff').stroke();
    star(doc, sx, sy, 16, '#ffffff');
    return { x: 70, y: 80, w: W - 140, h: H - 166 };
  },
  diploma(doc, W, H, p) {
    doc.rect(16, 16, W - 32, H - 32).fill(p.main);
    doc.rect(36, 36, W - 72, H - 72).fill('#ffffff');
    for (let x = 44; x < W - 52; x += 14) {
      doc.rect(x, 44, 6, 6).fill(p.accent);
      doc.rect(x, H - 50, 6, 6).fill(p.accent);
    }
    for (let y = 58; y < H - 58; y += 14) {
      doc.rect(44, y, 6, 6).fill(p.accent);
      doc.rect(W - 50, y, 6, 6).fill(p.accent);
    }
    return { x: 80, y: 110, w: W - 160, h: H - 220 };
  },
  stars(doc, W, H, p) {
    doc
      .roundedRect(20, 20, W - 40, H - 40, 28)
      .lineWidth(4)
      .dash(10, { space: 6 })
      .strokeColor(p.main)
      .stroke();
    doc.undash();
    const spots: [number, number, number][] = [
      [70, 70, 18],
      [130, 50, 9],
      [W - 70, 70, 18],
      [W - 140, 55, 10],
      [70, H - 70, 16],
      [W - 70, H - 70, 16],
      [W - 130, H - 50, 9],
      [140, H - 52, 9],
    ];
    for (const [i, [x, y, r]] of spots.entries()) star(doc, x, y, r, i % 2 ? p.accent : p.main);
    return inset(W, H, 80);
  },
  sports(doc, W, H, p) {
    for (let i = 0; i < 3; i++) {
      const o = i * 26;
      doc
        .polygon([0, o], [W * 0.35 - o, 0 + o * 0], [W * 0.35 - o - 22, 0], [0, o + 22])
        .fill(i % 2 ? p.accent : p.main);
      doc
        .polygon([W, H - o], [W - W * 0.35 + o, H], [W - W * 0.35 + o + 22, H], [W, H - o - 22])
        .fill(i % 2 ? p.accent : p.main);
    }
    doc
      .rect(16, 16, W - 32, H - 32)
      .lineWidth(1.5)
      .strokeColor(p.main)
      .stroke();
    // Laurel: leaves along two arcs either side of the bottom centre.
    const cx = W / 2;
    const cy = H - 150;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const a = Math.PI / 2 + side * (0.35 + i * 0.22);
        const x = cx + 70 * Math.cos(a);
        const y = cy + 70 * Math.sin(a) * -1 + 70;
        doc
          .save()
          .translate(x, y)
          .rotate((a * 180) / Math.PI)
          .ellipse(0, 0, 9, 4)
          .fill(p.accent)
          .restore();
      }
    }
    return { x: 80, y: 60, w: W - 160, h: H - 120 };
  },
  geometric(doc, W, H, p) {
    doc.rect(0, 0, W, 46).fill(p.main);
    doc.rect(0, H - 46, W, 46).fill(p.main);
    for (let x = 23; x < W; x += 46) {
      for (const y of [23, H - 23]) {
        doc.rect(x - 11, y - 11, 22, 22).fill(p.accent);
        doc.save().translate(x, y).rotate(45).rect(-11, -11, 22, 22).fill(p.accent).restore();
        doc.circle(x, y, 6).fill(p.main);
      }
    }
    doc
      .rect(18, 60, W - 36, H - 120)
      .lineWidth(1)
      .strokeColor(p.accent)
      .stroke();
    return { x: 70, y: 80, w: W - 140, h: H - 160 };
  },
};
