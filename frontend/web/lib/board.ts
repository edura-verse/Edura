/**
 * The meeting whiteboard's document: objects keyed by id, drawn in insertion order. Mirrors
 * backend/src/modules/meetings/application/board.ts (the server validates and orders every op).
 */
export type Kind = 'pen' | 'hl' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'tri' | 'text' | 'img';
export interface Obj {
  id: string;
  k: Kind;
  c: string;
  s: number;
  pts?: number[];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  src?: string;
  /** Author, set by the server. */
  by?: string;
}
export type Op = { t: 'put'; o: Obj[] } | { t: 'del'; ids: string[] } | { t: 'clear' };
export type Board = Record<string, Obj>;

export function applyOp(b: Board, op: Op): void {
  if (op.t === 'clear') for (const k of Object.keys(b)) delete b[k];
  else if (op.t === 'del') for (const id of op.ids) delete b[id];
  else for (const o of op.o) b[o.id] = o;
}

export const newId = () =>
  (crypto.randomUUID?.() ?? `${Date.now()}${Math.random()}`)
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 32);

export const TEXT_SIZE = (s: number) => 12 + s * 2;

/** Axis-aligned box of an object in board units. */
export function bounds(o: Obj): { x: number; y: number; w: number; h: number } {
  if (o.pts) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < o.pts.length; i += 2) {
      const x = o.pts[i] as number;
      const y = o.pts[i + 1] as number;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const pad = o.s / 2;
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + o.s, h: y1 - y0 + o.s };
  }
  if (o.k === 'text') {
    const size = TEXT_SIZE(o.s);
    const lines = (o.text ?? '').split('\n');
    const w = Math.max(...lines.map((l) => l.length)) * size * 0.55;
    return { x: o.x ?? 0, y: o.y ?? 0, w, h: lines.length * size * 1.25 };
  }
  const x = Math.min(o.x ?? 0, (o.x ?? 0) + (o.w ?? 0));
  const y = Math.min(o.y ?? 0, (o.y ?? 0) + (o.h ?? 0));
  return { x, y, w: Math.abs(o.w ?? 0), h: Math.abs(o.h ?? 0) };
}

/** The topmost object under a board point (a few pixels of slack for thin strokes). */
export function hit(b: Board, x: number, y: number, slack: number): Obj | null {
  const all = Object.values(b);
  for (let i = all.length - 1; i >= 0; i--) {
    const o = all[i] as Obj;
    const r = bounds(o);
    if (x >= r.x - slack && x <= r.x + r.w + slack && y >= r.y - slack && y <= r.y + r.h + slack)
      return o;
  }
  return null;
}

/** A copy of the object moved by (dx, dy). */
export function moved(o: Obj, dx: number, dy: number): Obj {
  if (o.pts) return { ...o, pts: o.pts.map((v, i) => v + (i % 2 ? dy : dx)) };
  return { ...o, x: (o.x ?? 0) + dx, y: (o.y ?? 0) + dy };
}

const images = new Map<string, HTMLImageElement>();
/** Draws the board. `onImage` is called when an image finishes loading (draw again then). */
export function draw(ctx: CanvasRenderingContext2D, b: Board, onImage?: () => void): void {
  for (const o of Object.values(b)) {
    ctx.save();
    ctx.strokeStyle = o.c;
    ctx.fillStyle = o.c;
    ctx.lineWidth = o.s;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const p = o.pts ?? [];
    switch (o.k) {
      case 'hl':
      case 'pen':
      case 'line':
        if (o.k === 'hl') ctx.globalAlpha = 0.35;
        ctx.beginPath();
        ctx.moveTo(p[0] ?? 0, p[1] ?? 0);
        if (p.length === 2) ctx.lineTo((p[0] ?? 0) + 0.01, p[1] ?? 0);
        for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] as number, p[i + 1] as number);
        ctx.stroke();
        break;
      case 'arrow': {
        const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = p;
        const a = Math.atan2(y2 - y1, x2 - x1);
        const head = 8 + o.s * 2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(a - 0.45), y2 - head * Math.sin(a - 0.45));
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(a + 0.45), y2 - head * Math.sin(a + 0.45));
        ctx.stroke();
        break;
      }
      case 'rect':
        ctx.strokeRect(o.x ?? 0, o.y ?? 0, o.w ?? 0, o.h ?? 0);
        break;
      case 'ellipse':
        ctx.beginPath();
        ctx.ellipse(
          (o.x ?? 0) + (o.w ?? 0) / 2,
          (o.y ?? 0) + (o.h ?? 0) / 2,
          Math.abs(o.w ?? 0) / 2,
          Math.abs(o.h ?? 0) / 2,
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
        break;
      case 'tri':
        ctx.beginPath();
        ctx.moveTo((o.x ?? 0) + (o.w ?? 0) / 2, o.y ?? 0);
        ctx.lineTo((o.x ?? 0) + (o.w ?? 0), (o.y ?? 0) + (o.h ?? 0));
        ctx.lineTo(o.x ?? 0, (o.y ?? 0) + (o.h ?? 0));
        ctx.closePath();
        ctx.stroke();
        break;
      case 'text': {
        const size = TEXT_SIZE(o.s);
        ctx.font = `${size}px system-ui, sans-serif`;
        ctx.textBaseline = 'top';
        (o.text ?? '').split('\n').forEach((line, i) => {
          ctx.fillText(line, o.x ?? 0, (o.y ?? 0) + i * size * 1.25);
        });
        break;
      }
      case 'img': {
        let img = images.get(o.src ?? '');
        if (!img) {
          img = new Image();
          img.onload = () => onImage?.();
          img.src = o.src ?? '';
          images.set(o.src ?? '', img);
        }
        if (img.complete && img.naturalWidth)
          ctx.drawImage(img, o.x ?? 0, o.y ?? 0, o.w ?? 0, o.h ?? 0);
        break;
      }
    }
    ctx.restore();
  }
}

/** The whole board as a white-backed canvas (for PNG and PDF export). */
export function render(b: Board, max = 4000): HTMLCanvasElement {
  const boxes = Object.values(b).map(bounds);
  const x0 = Math.min(0, ...boxes.map((r) => r.x)) - 20;
  const y0 = Math.min(0, ...boxes.map((r) => r.y)) - 20;
  const x1 = Math.max(800, ...boxes.map((r) => r.x + r.w)) + 20;
  const y1 = Math.max(500, ...boxes.map((r) => r.y + r.h)) + 20;
  const scale = Math.min(1, max / Math.max(x1 - x0, y1 - y0));
  const c = document.createElement('canvas');
  c.width = Math.ceil((x1 - x0) * scale);
  c.height = Math.ceil((y1 - y0) * scale);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
  draw(ctx, b);
  return c;
}

/** A one-page PDF holding a JPEG (the board), sized to the image. No library needed. */
export function pdfFromJpeg(jpeg: Uint8Array, width: number, height: number): Blob {
  const w = Math.round(width * 0.75);
  const h = Math.round(height * 0.75);
  const enc = new TextEncoder();
  const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
  const parts: (string | Uint8Array)[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (p: string | Uint8Array) => {
    parts.push(p);
    len += typeof p === 'string' ? enc.encode(p).length : p.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = len;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
  );
  offsets[4] = len;
  push(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
  );
  push(jpeg);
  push('\nendstream\nendobj\n');
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = len;
  push(
    `xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`,
  );
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function exportBoard(b: Board, as: 'png' | 'pdf', name: string) {
  const c = render(b);
  const blob = await new Promise<Blob | null>((ok) =>
    c.toBlob(ok, as === 'png' ? 'image/png' : 'image/jpeg', 0.92),
  );
  if (!blob) return;
  if (as === 'png') return download(blob, `${name}.png`);
  download(pdfFromJpeg(new Uint8Array(await blob.arrayBuffer()), c.width, c.height), `${name}.pdf`);
}

/** Reads a picture file into a JPEG data URL small enough for one whiteboard op (server cap 200k chars). */
export async function imageToDataUrl(file: File): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = no;
      i.src = url;
    });
    for (const [side, q] of [
      [1280, 0.8],
      [1024, 0.7],
      [800, 0.6],
      [600, 0.5],
      [400, 0.5],
    ] as const) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const src = c.toDataURL('image/jpeg', q);
      if (src.length < 190_000) return { src, w: c.width, h: c.height };
    }
    throw new Error('too large');
  } finally {
    URL.revokeObjectURL(url);
  }
}
