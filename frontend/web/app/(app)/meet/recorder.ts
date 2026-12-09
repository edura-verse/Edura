import { applyOp, type Board, render } from '../../../lib/board';
import { messageFor, send } from '../../../lib/client';
import { gridRects, PartBuffer, pickMime } from '../../../lib/recording';
import type { OpsListener } from './whiteboard';

const W = 1280;
const H = 720;

/** What the recording shows right now (spec change 1). */
export interface Picture {
  screen?: MediaStream;
  /** The whiteboard is open and nothing is screen-shared. */
  board?: boolean;
  /** The sharer's camera (or the host's, for the whiteboard), in a corner box. */
  presenter?: { stream: MediaStream; name: string };
  cams: { stream: MediaStream; name: string }[];
}

export interface RecorderOptions {
  meetingId: string;
  title: string;
  picture: () => Picture;
  /** Every audio stream to mix: the host's microphone and everything pulled. */
  audio: () => MediaStream[];
  subscribe: (fn: OpsListener) => () => void;
  onFailed: (message: string) => void;
}

const OWN = {
  RECORDING_NOT_CONFIGURED: 'Recording is not set up for Edura yet.',
  RECORDING_BUSY: 'This meeting is already being recorded.',
};

/**
 * Records the meeting in the host's browser (spec 2026-12-09 §1): a 1280×720 canvas at 15 fps and
 * one mixed audio track, encoded to MP4 by MediaRecorder and uploaded straight to R2 in 5 MiB parts.
 */
export class MeetingRecorder {
  private id = '';
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly videos = new Map<MediaStream, HTMLVideoElement>();
  private readonly mixed = new Map<MediaStream, MediaStreamAudioSourceNode>();
  private ac: AudioContext | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private rec: MediaRecorder | null = null;
  private tick: Worker | null = null;
  private readonly parts = new PartBuffer();
  private uploads: Promise<void> = Promise.resolve();
  private failed = false;
  private board: Board = {};
  private boardSeq = 0;
  private boardImg: HTMLCanvasElement | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly o: RecorderOptions) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = this.canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  /** Call from the Record click (the AudioContext needs a user gesture). */
  async start(): Promise<void> {
    const mimeType = pickMime((t) => MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw new Error('Recording needs Chrome or Edge.');
    this.ac = new AudioContext();
    this.dest = this.ac.createMediaStreamDestination();
    await this.loadBoard();
    this.draw();
    const { ok, data } = await send('POST', `/meetings/${this.o.meetingId}/recordings`);
    if (!ok) {
      this.teardown();
      throw new Error(messageFor(data.code as string | undefined, OWN));
    }
    this.id = data.id as string;
    const stream = new MediaStream([
      ...this.canvas.captureStream(15).getVideoTracks(),
      ...this.dest.stream.getAudioTracks(),
    ]);
    this.rec = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 900_000,
      audioBitsPerSecond: 64_000,
    });
    this.rec.ondataavailable = (e) => {
      this.parts.add(e.data);
      this.pump(false);
    };
    this.rec.start(10_000);
    this.tick = new Worker('/meet-tick.js');
    this.tick.onmessage = () => this.draw();
  }

  /** Stop (button, meeting end or leaving): uploads what is left, then the server joins the parts. */
  async stop(): Promise<void> {
    const rec = this.rec;
    this.rec = null;
    if (rec && rec.state !== 'inactive') {
      const stopped = new Promise<void>((ok) => {
        rec.onstop = () => ok();
      });
      rec.stop(); // fires a last dataavailable, then stop
      await stopped;
    }
    this.pump(true);
    await this.uploads;
    this.teardown();
    if (this.id) await send('POST', `/meetings/${this.o.meetingId}/recordings/${this.id}/complete`);
  }

  private teardown() {
    this.tick?.terminate();
    this.tick = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    void this.ac?.close();
    for (const v of this.videos.values()) v.srcObject = null;
    this.videos.clear();
    this.mixed.clear();
  }

  /** Uploads the ready parts one after another (each with a fresh signed link, 3 tries). */
  private pump(last: boolean) {
    for (const { n, blob } of this.parts.take(last)) {
      this.uploads = this.uploads.then(async () => {
        if (this.failed) return;
        for (let attempt = 1; ; attempt++) {
          const { ok, data } = await send(
            'POST',
            `/meetings/${this.o.meetingId}/recordings/${this.id}/part`,
            { n },
          );
          const put =
            ok &&
            (await fetch(data.url as string, { method: 'PUT', body: blob })
              .then((r) => r.ok)
              .catch(() => false));
          if (put) return;
          if (attempt === 3) {
            this.failed = true;
            this.o.onFailed('The recording could not be uploaded. Check your connection.');
            return;
          }
          await new Promise((r) => setTimeout(r, 2000 * attempt));
        }
      });
    }
  }

  // ── The picture ──────────────────────────────────────────────────────

  private async loadBoard() {
    const r = await fetch(`/api/meetings/${this.o.meetingId}/board`, {
      credentials: 'same-origin',
    });
    if (r.ok) {
      const b = (await r.json()) as { seq: number; objects: Board };
      this.board = b.objects;
      this.boardSeq = b.seq;
    }
    this.unsubscribe = this.o.subscribe((ops) => {
      for (const { seq, op } of ops)
        if (seq > this.boardSeq) {
          applyOp(this.board, op);
          this.boardSeq = seq;
          this.boardImg = null;
        }
    });
  }

  private video(stream: MediaStream): HTMLVideoElement | null {
    let v = this.videos.get(stream);
    if (!v) {
      v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.srcObject = stream;
      void v.play().catch(() => undefined);
      this.videos.set(stream, v);
    }
    return v.readyState >= 2 ? v : null;
  }

  /** Draws `src` inside the box, keeping its shape (cover = fill the box, cropping). */
  private fit(
    src: HTMLVideoElement | HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
    cover = false,
  ) {
    const video = src instanceof HTMLVideoElement;
    const sw = (video ? src.videoWidth : src.width) || w;
    const sh = (video ? src.videoHeight : src.height) || h;
    const s = cover ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
    const dw = sw * s;
    const dh = sh * s;
    this.g.save();
    this.g.beginPath();
    this.g.rect(x, y, w, h);
    this.g.clip();
    this.g.drawImage(src, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    this.g.restore();
  }

  private label(text: string, x: number, y: number) {
    const g = this.g;
    g.font = '600 20px system-ui, sans-serif';
    const w = g.measureText(text).width + 16;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(x, y - 30, w, 30);
    g.fillStyle = '#fff';
    g.fillText(text, x + 8, y - 8);
  }

  private draw() {
    this.mix();
    const g = this.g;
    const p = this.o.picture();
    g.fillStyle = '#111';
    g.fillRect(0, 0, W, H);
    const screen = p.screen && this.video(p.screen);
    if (screen || p.board) {
      if (screen) this.fit(screen, 0, 0, W, H);
      else {
        this.boardImg ??= render(this.board, W);
        g.fillStyle = '#fff';
        g.fillRect(0, 0, W, H);
        this.fit(this.boardImg, 0, 0, W, H);
      }
      const cam = p.presenter && this.video(p.presenter.stream);
      if (cam && p.presenter) {
        this.fit(cam, W - 336, H - 196, 320, 180, true);
        this.label(p.presenter.name, W - 336, H - 16);
      }
      return;
    }
    const cams = p.cams
      .map((c) => ({ v: this.video(c.stream), name: c.name }))
      .filter((c): c is { v: HTMLVideoElement; name: string } => c.v !== null);
    if (cams.length) {
      gridRects(cams.length, W, H).forEach((r, i) => {
        const c = cams[i];
        if (!c) return;
        this.fit(c.v, r.x, r.y, r.w, r.h, true);
        this.label(c.name, r.x + 8, r.y + r.h - 8);
      });
      return;
    }
    g.fillStyle = '#fff';
    g.font = '600 44px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(this.o.title, W / 2, H / 2);
    g.textAlign = 'start';
  }

  /** Keeps the mix in step with who is sending audio (people join, leave, mute). */
  private mix() {
    const ac = this.ac;
    const dest = this.dest;
    if (!ac || !dest) return;
    const now = new Set(this.o.audio().filter((s) => s.getAudioTracks().length));
    for (const [s, node] of this.mixed)
      if (!now.has(s)) {
        node.disconnect();
        this.mixed.delete(s);
      }
    for (const s of now)
      if (!this.mixed.has(s)) {
        const node = ac.createMediaStreamSource(s);
        node.connect(dest);
        this.mixed.set(s, node);
      }
  }
}
