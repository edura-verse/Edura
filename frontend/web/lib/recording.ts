/** R2 needs every part but the last to be the same size, at least 5 MiB. */
export const PART_BYTES = 5 * 1024 * 1024;
/** MP4 only: Chrome's MP4 has a length and can be jumped around in; its WebM can't (spec change 2). */
export const MP4_TYPES = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus'];

export function pickMime(isSupported: (t: string) => boolean): string | null {
  return MP4_TYPES.find(isSupported) ?? null;
}

/** Holds what MediaRecorder produced and hands out R2 parts: all PART_BYTES except the last. */
export class PartBuffer {
  private held: Blob = new Blob([]);
  private next = 1;
  constructor(private readonly partBytes = PART_BYTES) {}

  add(b: Blob): void {
    if (b.size) this.held = new Blob([this.held, b]);
  }

  /** The full parts ready now; with last, also what is left (the final, smaller part). */
  take(last = false): { n: number; blob: Blob }[] {
    const out: { n: number; blob: Blob }[] = [];
    let at = 0;
    while (this.held.size - at >= this.partBytes) {
      out.push({ n: this.next++, blob: this.held.slice(at, at + this.partBytes) });
      at += this.partBytes;
    }
    if (last && this.held.size > at) {
      out.push({ n: this.next++, blob: this.held.slice(at) });
      at = this.held.size;
    }
    this.held = this.held.slice(at);
    return out;
  }
}

/** "Available for 51 more hours"; null once it has expired (or has no expiry yet). */
export function timeLeft(expiresAt: string | null, now: number): string | null {
  if (!expiresAt) return null;
  const ms = Date.parse(expiresAt) - now;
  if (ms <= 0) return null;
  const h = Math.floor(ms / 3600_000);
  if (h >= 1) return `Available for ${h} more hour${h === 1 ? '' : 's'}`;
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return `Available for ${m} more minute${m === 1 ? '' : 's'}`;
}

/** Tiles for up to 9 cameras, left to right, top to bottom. */
export function gridRects(n: number, w: number, h: number, gap = 8) {
  const k = Math.min(9, n);
  if (!k) return [];
  const cols = Math.ceil(Math.sqrt(k));
  const rows = Math.ceil(k / cols);
  const tw = (w - gap * (cols - 1)) / cols;
  const th = (h - gap * (rows - 1)) / rows;
  return Array.from({ length: k }, (_, i) => ({
    x: (i % cols) * (tw + gap),
    y: Math.floor(i / cols) * (th + gap),
    w: tw,
    h: th,
  }));
}

/** One subtitle, as the server times it (GET …/captions?format=json). */
export interface Cue {
  startMs: number;
  endMs: number;
  name: string;
  text: string;
}

export function activeCues(list: Cue[], tMs: number, max = 2): Cue[] {
  return list.filter((c) => c.startMs <= tMs && tMs < c.endMs).slice(-max);
}

/** Splits at spaces so each line fits maxWidth (a single long word stays whole). */
export function wrapLines(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && measure(next) > maxWidth) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
