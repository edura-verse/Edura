import { join } from 'node:path';
import jpeg from 'jpeg-js';
import * as ort from 'onnxruntime-node';
import { AppError } from '../errors/app-error.js';
import { type FaceEngine, type FaceReading, MIN_SCORE } from './engine.js';

/**
 * Faces matched on Edura's own server (spec 2026-12-05): OpenCV Zoo's YuNet detector (MIT) and
 * SFace recogniser (Apache-2.0) run by onnxruntime. Mirrors OpenCV's FaceDetectorYN and
 * FaceRecognizerSF so OpenCV's published threshold applies. Photos never leave Edura.
 */
export const MODELS = {
  detector: 'face_detection_yunet_2023mar.onnx',
  recogniser: 'face_recognition_sface_2021dec.onnx',
};

const SIZE = 640; // YuNet input (fixed in the 2023mar model)
const STRIDES = [8, 16, 32];
const NMS_IOU = 0.3;
/** Where SFace expects the five landmarks in its 112x112 input (OpenCV face_recognize.cpp). */
const TEMPLATE: [number, number][] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

interface Img {
  width: number;
  height: number;
  data: Uint8Array; // RGBA
}
interface Det {
  box: [number, number, number, number];
  score: number;
  landmarks: [number, number][];
}

const rgb = new Float64Array(3);

/** Bilinear sample at (x, y) into `rgb` (edges clamped; outside the image is black). Hot loop: no allocations. */
function sample(img: Img, x: number, y: number): void {
  const { width: w, height: h, data } = img;
  if (x < -1 || y < -1 || x > w || y > h) {
    rgb[0] = rgb[1] = rgb[2] = 0;
    return;
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const xa = x0 < 0 ? 0 : x0 >= w ? w - 1 : x0;
  const xb = x0 + 1 >= w ? w - 1 : x0 + 1 < 0 ? 0 : x0 + 1;
  const ya = y0 < 0 ? 0 : y0 >= h ? h - 1 : y0;
  const yb = y0 + 1 >= h ? h - 1 : y0 + 1 < 0 ? 0 : y0 + 1;
  const p00 = (ya * w + xa) * 4;
  const p01 = (ya * w + xb) * 4;
  const p10 = (yb * w + xa) * 4;
  const p11 = (yb * w + xb) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w01 = fx * (1 - fy);
  const w10 = (1 - fx) * fy;
  const w11 = fx * fy;
  for (let c = 0; c < 3; c++) {
    rgb[c] =
      (data[p00 + c] as number) * w00 +
      (data[p01 + c] as number) * w01 +
      (data[p10 + c] as number) * w10 +
      (data[p11 + c] as number) * w11;
  }
}

/** Scaled into the top-left of a 640x640 BGR canvas (zero padding), NCHW float 0-255. */
function detectorInput(img: Img) {
  const scale = SIZE / Math.max(img.width, img.height);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const plane = SIZE * SIZE;
  const t = new Float32Array(3 * plane);
  for (let y = 0; y < h; y++) {
    const sy = (y + 0.5) / scale - 0.5;
    for (let x = 0; x < w; x++) {
      sample(img, (x + 0.5) / scale - 0.5, sy);
      const i = y * SIZE + x;
      t[i] = rgb[2] as number; // B
      t[plane + i] = rgb[1] as number; // G
      t[2 * plane + i] = rgb[0] as number; // R
    }
  }
  return { tensor: new ort.Tensor('float32', t, [1, 3, SIZE, SIZE]), scale };
}

const iou = (a: Det['box'], b: Det['box']) => {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a[2] * a[3] + b[2] * b[3] - inter || 1);
};

/** YuNet's anchor-free outputs to faces in original-image pixels (OpenCV face_detect.cpp). */
function decode(out: Record<string, ort.Tensor>, scale: number): Det[] {
  const found: Det[] = [];
  for (const s of STRIDES) {
    const cls = out[`cls_${s}`]?.data as Float32Array;
    const obj = out[`obj_${s}`]?.data as Float32Array;
    const bbox = out[`bbox_${s}`]?.data as Float32Array;
    const kps = out[`kps_${s}`]?.data as Float32Array;
    const cols = SIZE / s;
    const rows = SIZE / s;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const clamp = (v: number) => Math.min(Math.max(v, 0), 1);
        const score = Math.sqrt(clamp(cls[i] as number) * clamp(obj[i] as number));
        if (score < MIN_SCORE) continue;
        const cx = (c + (bbox[i * 4] as number)) * s;
        const cy = (r + (bbox[i * 4 + 1] as number)) * s;
        const w = Math.exp(bbox[i * 4 + 2] as number) * s;
        const h = Math.exp(bbox[i * 4 + 3] as number) * s;
        const landmarks: [number, number][] = [];
        for (let n = 0; n < 5; n++) {
          landmarks.push([
            (((kps[i * 10 + 2 * n] as number) + c) * s) / scale,
            (((kps[i * 10 + 2 * n + 1] as number) + r) * s) / scale,
          ]);
        }
        found.push({
          box: [(cx - w / 2) / scale, (cy - h / 2) / scale, w / scale, h / scale],
          score,
          landmarks,
        });
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept: Det[] = [];
  for (const d of found) if (kept.every((k) => iou(k.box, d.box) <= NMS_IOU)) kept.push(d);
  return kept;
}

/**
 * The 112x112 RGB face SFace expects: a similarity transform (least squares, Umeyama without
 * reflection) moving the five landmarks onto TEMPLATE.
 */
function alignedInput(img: Img, lm: [number, number][]) {
  const pts = lm.map((s, i) => ({ s, d: TEMPLATE[i] as [number, number] }));
  const n = pts.length;
  let smx = 0;
  let smy = 0;
  let dmx = 0;
  let dmy = 0;
  for (const { s, d } of pts) {
    smx += s[0] / n;
    smy += s[1] / n;
    dmx += d[0] / n;
    dmy += d[1] / n;
  }
  let a = 0;
  let b = 0;
  let norm = 0;
  for (const { s, d } of pts) {
    const sx = s[0] - smx;
    const sy = s[1] - smy;
    const dx = d[0] - dmx;
    const dy = d[1] - dmy;
    a += sx * dx + sy * dy;
    b += sx * dy - sy * dx;
    norm += sx * sx + sy * sy;
  }
  const p = a / (norm || 1);
  const q = b / (norm || 1);
  // dst = [[p, -q], [q, p]] * src + t; invert it to find the source pixel of each output pixel.
  const tx = dmx - (p * smx - q * smy);
  const ty = dmy - (q * smx + p * smy);
  const det = p * p + q * q || 1;
  const plane = 112 * 112;
  const t = new Float32Array(3 * plane);
  for (let v = 0; v < 112; v++) {
    for (let u = 0; u < 112; u++) {
      const ux = u - tx;
      const vy = v - ty;
      const x = (p * ux + q * vy) / det;
      const y = (-q * ux + p * vy) / det;
      sample(img, x, y);
      const i = v * 112 + u;
      t[i] = rgb[0] as number; // R
      t[plane + i] = rgb[1] as number; // G
      t[2 * plane + i] = rgb[2] as number; // B
    }
  }
  return new ort.Tensor('float32', t, [1, 3, 112, 112]);
}

/** Errors only: the SFace export makes onnxruntime print hundreds of harmless warnings. */
const QUIET = { logSeverityLevel: 3 } as const;

export class OnnxFaceEngine implements FaceEngine {
  private sessions?: Promise<{ det: ort.InferenceSession; rec: ort.InferenceSession }>;

  constructor(private readonly dir: string) {}

  private load() {
    this.sessions ??= Promise.all([
      ort.InferenceSession.create(join(this.dir, MODELS.detector), QUIET),
      ort.InferenceSession.create(join(this.dir, MODELS.recogniser), QUIET),
    ])
      .then(([det, rec]) => ({ det, rec }))
      .catch((e) => {
        this.sessions = undefined; // try again next time (e.g. models fetched later)
        throw e;
      });
    return this.sessions.catch(() => {
      throw new AppError('FACE_ENGINE_UNAVAILABLE');
    });
  }

  async read(buf: Buffer): Promise<FaceReading> {
    const { det, rec } = await this.load();
    let img: Img;
    try {
      img = jpeg.decode(buf, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: 12,
        maxMemoryUsageInMB: 128,
      });
    } catch {
      return { count: 0 }; // not a readable JPEG: no face
    }
    const { tensor, scale } = detectorInput(img);
    const found = decode(await det.run({ [det.inputNames[0] as string]: tensor }), scale);
    const [only] = found;
    if (found.length !== 1 || !only) return { count: found.length };
    const out = await rec.run({ [rec.inputNames[0] as string]: alignedInput(img, only.landmarks) });
    const embedding = Array.from(out[rec.outputNames[0] as string]?.data as Float32Array);
    return { count: 1, face: { ...only, embedding } };
  }
}
