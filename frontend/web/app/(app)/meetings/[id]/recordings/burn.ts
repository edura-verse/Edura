import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  VideoSample,
} from 'mediabunny';
import { activeCues, type Cue, wrapLines } from '../../../../../lib/recording';

/** WebCodecs is what draws the subtitles into the video; older Firefox lacks it. */
export const canBurn = () =>
  typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoDecoder' in window;

export class BurnError extends Error {
  constructor(readonly code: string | undefined) {
    super(code ?? 'burn failed');
  }
}

/**
 * The recording with its subtitles drawn into every frame, made in this browser (spec §3): the
 * video is fetched whole from a 5-minute link (the link is checked when the download starts, so a
 * long download still finishes), decoded, drawn on and encoded again as MP4. Audio is copied.
 */
export async function burn(
  meetingId: string,
  rid: string,
  onProgress: (p: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const api = async <T>(p: string): Promise<T> => {
    const r = await fetch(`/api/meetings/${meetingId}/recordings/${rid}/${p}`, {
      credentials: 'same-origin',
      signal,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new BurnError((body as { code?: string }).code);
    return body as T;
  };
  const cues = await api<Cue[]>('captions?format=json');
  const { url } = await api<{ url: string }>('video');
  const res = await fetch(url, { signal });
  if (!res.ok) throw new BurnError(undefined);
  const input = new Input({ source: new BlobSource(await res.blob()), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  let canvas: OffscreenCanvas | null = null;
  const conversion = await Conversion.init({
    input,
    output,
    video: {
      forceTranscode: true,
      process: (sample) => {
        const w = sample.displayWidth;
        const h = sample.displayHeight;
        canvas ??= new OffscreenCanvas(w, h);
        const g = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
        sample.draw(g, 0, 0, w, h);
        drawCues(g, activeCues(cues, sample.timestamp * 1000), w, h);
        return new VideoSample(canvas, { timestamp: sample.timestamp, duration: sample.duration });
      },
    },
  });
  if (!conversion.isValid) throw new BurnError('UNSUPPORTED');
  conversion.onProgress = (p) => onProgress(p);
  signal.addEventListener('abort', () => void conversion.cancel(), { once: true });
  await conversion.execute();
  return new Blob([output.target.buffer as ArrayBuffer], { type: 'video/mp4' });
}

/** White text on a dark band at the bottom, like a TV subtitle; at most three lines. */
function drawCues(g: OffscreenCanvasRenderingContext2D, list: Cue[], w: number, h: number) {
  if (!list.length) return;
  const size = Math.round(h / 22);
  g.font = `600 ${size}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const lines = list
    .flatMap((c) => wrapLines(`${c.name}: ${c.text}`, w * 0.9, (s) => g.measureText(s).width))
    .slice(-3);
  let y = h - size;
  for (const line of [...lines].reverse()) {
    const tw = g.measureText(line).width;
    g.fillStyle = 'rgba(0,0,0,0.72)';
    g.fillRect((w - tw) / 2 - 10, y - size * 1.1, tw + 20, size * 1.45);
    g.fillStyle = '#fff';
    g.fillText(line, w / 2, y);
    y -= size * 1.5;
  }
}
