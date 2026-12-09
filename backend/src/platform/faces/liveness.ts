/** Head poses asked for at enrolment and check-in. "left"/"right" are the person's own. */
export type Pose = 'front' | 'left' | 'right';
export const POSES: Pose[] = ['front', 'left', 'right'];

type Pt = [number, number];

// ponytail: fixed thresholds on YuNet landmarks; tune with real check-ins (the calibration knob).
/** Yaw beyond this counts as a turn. */
export const TURN = 0.12;
/** Yaw within this counts as looking straight. */
export const FRONT = 0.1;
/** The turned frames must differ by at least this much (a held-up photo does not move). */
export const SPREAD = 0.2;

/**
 * Horizontal head turn from YuNet's landmarks (right eye, left eye, nose, ...): the nose's offset
 * from the eye midpoint relative to the eye distance. Camera frames are not mirrored, so when the
 * person turns to their own left the nose moves to the image's right: positive.
 */
export function yawOf(landmarks: Pt[]): number {
  const [re, le, nose] = landmarks as [Pt, Pt, Pt];
  const midX = (re[0] + le[0]) / 2;
  const eyeDist = Math.hypot(le[0] - re[0], le[1] - re[1]) || 1;
  return (nose[0] - midX) / eyeDist;
}

export function poseOf(yaw: number): Pose | null {
  if (yaw >= TURN) return 'left';
  if (yaw <= -TURN) return 'right';
  if (Math.abs(yaw) < FRONT) return 'front';
  return null;
}

/** Every frame shows the pose asked for, in that order, and the head really moved. */
export function posesMatch(order: Pose[], yaws: number[]): boolean {
  if (order.length !== yaws.length) return false;
  if (!order.every((p, i) => poseOf(yaws[i] as number) === p)) return false;
  return Math.max(...yaws) - Math.min(...yaws) >= SPREAD;
}

/** A random order of the three poses for one check-in. */
export function randomOrder(rand: () => number = Math.random): Pose[] {
  const o = [...POSES];
  for (let i = o.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [o[i], o[j]] = [o[j] as Pose, o[i] as Pose];
  }
  return o;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return dot / (Math.sqrt(na * nb) || 1);
}

/** OpenCV's published SFace cosine threshold. ponytail: one constant, tune with real check-ins. */
export const MATCH = 0.363;

/** The enrolment template: the normalised mean of the frames' normalised embeddings. */
export function template(embeddings: ArrayLike<number>[]): number[] {
  const n = embeddings[0]?.length ?? 0;
  const sum = new Array<number>(n).fill(0);
  for (const e of embeddings) {
    const len = Math.sqrt(Array.from(e).reduce((s, x) => s + x * x, 0)) || 1;
    for (let i = 0; i < n; i++) sum[i] = (sum[i] as number) + (e[i] as number) / len;
  }
  const len = Math.sqrt(sum.reduce((s, x) => s + x * x, 0)) || 1;
  return sum.map((x) => x / len);
}
