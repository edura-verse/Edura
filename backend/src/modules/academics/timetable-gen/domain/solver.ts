import { preflight } from './preflight.js';
import { buildSlots, overlapMatrix, type Slots } from './slots.js';
import {
  DEFAULT_WEIGHTS,
  type GenInput,
  type GenOptions,
  type GenRequirement,
  type GenResult,
  type Issue,
  type PlacedLesson,
  type RoomType,
  type Score,
  type Unplaced,
  type Weights,
} from './types.js';

/** Small seeded PRNG (mulberry32): same seed, same tie-breaks. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPE_LABEL: Record<RoomType, string> = {
  classroom: 'classroom',
  lab: 'lab',
  computer: 'computer room',
  hall: 'hall',
};
const BIG = 1_000_000;

interface Decision {
  l: number;
  alts: number[];
}

/**
 * Feasible timetable finder: most-constrained-first construction with forward checking, limited
 * backtracking and restarts, a repair step that ejects one or two blocking lessons, and a
 * swap-move local search on the soft score. It finds A feasible timetable and scores it; it never
 * claims the result is optimal.
 */
class Engine {
  readonly sl: Slots;
  readonly S: number;
  readonly P: number;
  readonly D: number;
  readonly C: number;
  readonly T: number;
  readonly R: number;
  readonly Q: number;
  readonly classIdx = new Map<string, number>();
  readonly teacherIdx = new Map<string, number>();
  readonly roomIdx = new Map<string, number>();
  readonly reqs: GenRequirement[];
  readonly reqClass: number[];
  readonly reqTeacher: number[];
  readonly reqType: (RoomType | null)[];
  readonly reqSuit: number[][];
  readonly reqDouble: boolean[];
  readonly classReqs: number[][];
  readonly teacherReqs: number[][];
  readonly typeReqs = new Map<RoomType, number[]>();
  readonly blocked: Uint8Array;
  readonly pref: Uint8Array;
  readonly hasPref: Uint8Array;
  readonly maxDay: number[];
  readonly maxWeek: number[];
  readonly maxCons: number[];

  // lessons
  lq: number[] = [];
  lc: number[] = [];
  lt: number[] = [];
  lfixed: boolean[] = [];
  classLessons: number[][];
  reqLessons: number[][];
  slotOf!: Int32Array;
  roomOf!: Int32Array;
  L = 0;

  // board
  classAt: Int32Array;
  teacherAt: Int32Array;
  roomAt: Int32Array;
  tDay: Int32Array;
  tWeek: Int32Array;

  // search bookkeeping
  skipped: boolean[];
  domCount: Int32Array;
  dirty: Uint8Array;
  tCost: number[];
  cCost: number[];
  scratch: Int32Array;
  backtracks = 0;
  sliceAt = 0;
  readonly roomBlocked: Uint8Array;
  rng: () => number;
  noise = 0.2;

  constructor(
    readonly input: GenInput,
    readonly reqsIn: GenRequirement[],
    readonly W: Weights,
    readonly comfort: number,
    rng: () => number,
  ) {
    this.rng = rng;
    this.sl = buildSlots(input);
    this.S = this.sl.S;
    this.P = this.sl.P;
    this.D = this.sl.D;
    this.C = input.classes.length;
    this.T = input.teachers.length;
    this.R = input.rooms.length;
    for (const [i, c] of input.classes.entries()) this.classIdx.set(c.id, i);
    for (const [i, t] of input.teachers.entries()) this.teacherIdx.set(t.id, i);
    for (const [i, r] of input.rooms.entries()) this.roomIdx.set(r.id, i);
    this.reqs = reqsIn;
    this.Q = reqsIn.length;
    this.reqClass = reqsIn.map((r) => this.classIdx.get(r.classId) ?? -1);
    this.reqTeacher = reqsIn.map((r) =>
      r.teacherId ? (this.teacherIdx.get(r.teacherId) ?? -1) : -1,
    );
    this.reqType = reqsIn.map((r) => r.roomType);
    this.reqDouble = reqsIn.map((r) => r.allowDouble);
    this.reqSuit = reqsIn.map((r, q) => {
      if (!r.roomType) return [];
      const size = input.classes[this.reqClass[q] as number]?.size ?? null;
      const out: number[] = [];
      input.rooms.forEach((room, i) => {
        if (room.type !== r.roomType) return;
        if (room.capacity !== null && size !== null && room.capacity < size) return;
        out.push(i);
      });
      return out;
    });
    this.classReqs = Array.from({ length: this.C }, () => []);
    this.teacherReqs = Array.from({ length: this.T }, () => []);
    reqsIn.forEach((_, q) => {
      this.classReqs[this.reqClass[q] as number]?.push(q);
      const t = this.reqTeacher[q] as number;
      if (t >= 0) this.teacherReqs[t]?.push(q);
      const ty = this.reqType[q];
      if (ty) this.typeReqs.set(ty, [...(this.typeReqs.get(ty) ?? []), q]);
    });
    const tIdx = this.teacherIdx;
    this.blocked = overlapMatrix(
      this.sl,
      [...input.unavailable, ...input.externalBusy],
      tIdx,
      this.T,
    );
    this.pref = overlapMatrix(this.sl, input.preferred, tIdx, this.T);
    this.roomBlocked = overlapMatrix(
      this.sl,
      (input.externalRoomBusy ?? []).map((i) => ({
        teacherId: i.roomId,
        day: i.day,
        startMin: i.startMin,
        endMin: i.endMin,
      })),
      this.roomIdx,
      this.R,
    );
    this.hasPref = new Uint8Array(this.T);
    for (const iv of input.preferred) {
      const t = tIdx.get(iv.teacherId);
      if (t !== undefined) this.hasPref[t] = 1;
    }
    this.maxDay = input.teachers.map((t) => t.maxPerDay ?? BIG);
    this.maxWeek = input.teachers.map((t) => t.maxPerWeek ?? BIG);
    this.maxCons = input.teachers.map((t) => t.maxConsecutive ?? BIG);
    this.classLessons = Array.from({ length: this.C }, () => []);
    this.reqLessons = Array.from({ length: this.Q }, () => []);
    this.classAt = new Int32Array(this.C * this.S).fill(-1);
    this.teacherAt = new Int32Array(this.T * this.S).fill(-1);
    this.roomAt = new Int32Array(this.R * this.S).fill(-1);
    this.tDay = new Int32Array(this.T * this.D);
    this.tWeek = new Int32Array(this.T);
    this.skipped = new Array(this.Q).fill(false);
    this.domCount = new Int32Array(this.Q);
    this.dirty = new Uint8Array(this.Q).fill(1);
    this.tCost = new Array(this.T).fill(0);
    this.cCost = new Array(this.C).fill(0);
    this.scratch = new Int32Array(Math.max(1, this.Q * this.D));
  }

  addLesson(q: number, fixed: boolean): number {
    const l = this.L++;
    this.lq.push(q);
    this.lc.push(this.reqClass[q] as number);
    this.lt.push(this.reqTeacher[q] as number);
    this.lfixed.push(fixed);
    this.classLessons[this.reqClass[q] as number]?.push(l);
    this.reqLessons[q]?.push(l);
    return l;
  }
  finishLessons(): void {
    this.slotOf = new Int32Array(this.L).fill(-1);
    this.roomOf = new Int32Array(this.L).fill(-1);
  }

  // ── feasibility ──────────────────────────────────────────────────────────
  /** Teacher side of the rules, for teacher index t (or -1) at slot s. */
  teacherOk(t: number, s: number): boolean {
    if (t < 0) return true;
    const S = this.S;
    const k = t * S + s;
    if (this.blocked[k] || this.teacherAt[k] !== -1) return false;
    if ((this.tDay[t * this.D + ((s / this.P) | 0)] as number) >= (this.maxDay[t] as number))
      return false;
    if ((this.tWeek[t] as number) >= (this.maxWeek[t] as number)) return false;
    const mc = this.maxCons[t] as number;
    if (mc < this.P && this.runThrough(t, s) > mc) return false;
    return true;
  }
  /** Length of the teacher's unbroken run if they also taught at s. */
  runThrough(t: number, s: number): number {
    const S = this.S;
    const P = this.P;
    let n = 1;
    let k = s;
    while (k % P > 0 && this.sl.adjacentNext[k - 1] && this.teacherAt[t * S + k - 1] !== -1) {
      n++;
      k--;
    }
    k = s;
    while (k % P < P - 1 && this.sl.adjacentNext[k] && this.teacherAt[t * S + k + 1] !== -1) {
      n++;
      k++;
    }
    return n;
  }
  fits(c: number, t: number, s: number): boolean {
    return this.classAt[c * this.S + s] === -1 && this.teacherOk(t, s);
  }
  /** -2 no room needed, -1 none free, else a free suitable room. */
  roomFor(q: number, s: number): number {
    if (!this.reqType[q]) return -2;
    for (const r of this.reqSuit[q] as number[])
      if (this.roomAt[r * this.S + s] === -1 && !this.roomBlocked[r * this.S + s]) return r;
    return -1;
  }
  feasible(q: number, s: number): boolean {
    return (
      this.fits(this.reqClass[q] as number, this.reqTeacher[q] as number, s) &&
      this.roomFor(q, s) !== -1
    );
  }

  // ── board changes ────────────────────────────────────────────────────────
  place(l: number, s: number, r: number): void {
    const c = this.lc[l] as number;
    const t = this.lt[l] as number;
    this.slotOf[l] = s;
    this.roomOf[l] = r < 0 ? -1 : r;
    this.classAt[c * this.S + s] = l;
    if (t >= 0) {
      this.teacherAt[t * this.S + s] = l;
      this.bump(t, s, 1);
    }
    if (r >= 0) this.roomAt[r * this.S + s] = l;
    this.touch(l, r);
  }
  unplace(l: number): void {
    const s = this.slotOf[l] as number;
    if (s < 0) return;
    const c = this.lc[l] as number;
    const t = this.lt[l] as number;
    const r = this.roomOf[l] as number;
    this.classAt[c * this.S + s] = -1;
    if (t >= 0) {
      this.teacherAt[t * this.S + s] = -1;
      this.bump(t, s, -1);
    }
    if (r >= 0) this.roomAt[r * this.S + s] = -1;
    this.slotOf[l] = -1;
    this.roomOf[l] = -1;
    this.touch(l, r);
  }
  private bump(t: number, s: number, by: number): void {
    const i = t * this.D + ((s / this.P) | 0);
    this.tDay[i] = (this.tDay[i] as number) + by;
    this.tWeek[t] = (this.tWeek[t] as number) + by;
  }
  /** Marks the requirements whose domain a change at lesson l can alter. */
  touch(l: number, r: number): void {
    for (const q of this.classReqs[this.lc[l] as number] as number[]) this.dirty[q] = 1;
    const t = this.lt[l] as number;
    if (t >= 0) for (const q of this.teacherReqs[t] as number[]) this.dirty[q] = 1;
    if (r >= 0) {
      const ty = this.input.rooms[r]?.type;
      if (ty) for (const q of this.typeReqs.get(ty) ?? []) this.dirty[q] = 1;
    }
  }
  unplaceAllMovable(): void {
    for (let l = 0; l < this.L; l++) if (!this.lfixed[l]) this.unplace(l);
    this.skipped.fill(false);
  }
  nextUnplaced(q: number): number {
    for (const l of this.reqLessons[q] as number[])
      if (this.slotOf[l] === -1 && !this.lfixed[l]) return l;
    return -1;
  }
  remaining(q: number): number {
    let n = 0;
    for (const l of this.reqLessons[q] as number[])
      if (this.slotOf[l] === -1 && !this.lfixed[l]) n++;
    return n;
  }
  unplacedCount(): number {
    let n = 0;
    for (let l = 0; l < this.L; l++) if (this.slotOf[l] === -1) n++;
    return n;
  }

  // ── construction ─────────────────────────────────────────────────────────
  domain(q: number): number {
    if (!this.dirty[q]) return this.domCount[q] as number;
    let n = 0;
    for (let s = 0; s < this.S; s++) if (this.feasible(q, s)) n++;
    this.domCount[q] = n;
    this.dirty[q] = 0;
    return n;
  }

  /** Heuristic price of putting a lesson of requirement q in slot s (lower is better). */
  placeCost(q: number, s: number): number {
    const W = this.W;
    const c = this.reqClass[q] as number;
    const t = this.reqTeacher[q] as number;
    const d = (s / this.P) | 0;
    const p = s % this.P;
    let cost = 0;
    if (!this.reqDouble[q]) {
      let same = 0;
      for (const l of this.reqLessons[q] as number[]) {
        const sl = this.slotOf[l] as number;
        if (sl >= 0 && ((sl / this.P) | 0) === d) same++;
      }
      cost += W.subjectRepeat * same;
    }
    let cnt = 0;
    for (const l of this.classLessons[c] as number[]) {
      const sl = this.slotOf[l] as number;
      if (sl >= 0 && ((sl / this.P) | 0) === d) cnt++;
    }
    cost += W.dailyBalance * cnt * 0.5;
    if (t >= 0) {
      cost += W.dailyBalance * (this.tDay[t * this.D + d] as number) * 0.5;
      if (this.hasPref[t] && !this.pref[t * this.S + s]) cost += W.notPreferred;
      // gaps: idle periods between the teacher's first and last lesson of the day
      let first = p;
      let last = p;
      let k = 0;
      for (let i = 0; i < this.P; i++)
        if (this.teacherAt[t * this.S + d * this.P + i] !== -1) {
          k++;
          if (i < first) first = i;
          if (i > last) last = i;
        }
      if (k > 0) {
        let oldFirst = this.P;
        let oldLast = -1;
        for (let i = 0; i < this.P; i++)
          if (this.teacherAt[t * this.S + d * this.P + i] !== -1) {
            if (i < oldFirst) oldFirst = i;
            if (i > oldLast) oldLast = i;
          }
        const oldGaps = oldLast - oldFirst + 1 - k;
        const newGaps = last - first + 1 - (k + 1);
        cost += W.teacherGap * (newGaps - oldGaps);
      }
      const run = this.runThrough(t, s);
      if (run > this.comfort) cost += W.consecutive;
    }
    return cost + 0.04 * p + this.rng() * this.noise;
  }

  rankedSlots(q: number): number[] {
    const out: { s: number; c: number }[] = [];
    for (let s = 0; s < this.S; s++)
      if (this.feasible(q, s)) out.push({ s, c: this.placeCost(q, s) });
    out.sort((a, b) => a.c - b.c);
    return out.map((x) => x.s);
  }

  /** True about every 100 ms: the caller then yields so the event loop (progress writes) can run. */
  tick(): boolean {
    const now = performance.now();
    if (now - this.sliceAt < 100) return false;
    this.sliceAt = now;
    return true;
  }

  /** One construction attempt on the current board (fixed lessons already placed). */
  *construct(btLimit: number, deadline: number): Generator<void, void, void> {
    const stack: Decision[] = [];
    let bt = 0;
    for (;;) {
      if (performance.now() > deadline) return;
      if (this.tick()) yield;
      // pick the active requirement with the least slack (domain size minus lessons still to place)
      let best = -1;
      let bestSlack = Number.POSITIVE_INFINITY;
      let bestDom = 0;
      for (let q = 0; q < this.Q; q++) {
        if (this.skipped[q]) continue;
        const rem = this.remaining(q);
        if (rem === 0) continue;
        const dom = this.domain(q);
        const slack = dom - rem;
        if (
          slack < bestSlack ||
          (slack === bestSlack && (dom < bestDom || (dom === bestDom && this.rng() < 0.5)))
        ) {
          best = q;
          bestSlack = slack;
          bestDom = dom;
        }
      }
      if (best < 0) return; // nothing left to place
      const rem = this.remaining(best);
      if (bestSlack < 0) {
        // dead end for `best`
        if (this.repair(best)) continue;
        if (bt < btLimit && this.backtrack(stack)) {
          bt++;
          this.backtracks++;
          continue;
        }
        this.skipped[best] = true; // give up on it and carry on with the rest
        continue;
      }
      const ranked = this.rankedSlots(best);
      const l = this.nextUnplaced(best);
      const s = ranked[0] as number;
      this.place(l, s, this.roomFor(best, s));
      stack.push({ l, alts: ranked.slice(1, 4) });
      if (stack.length > 4000) stack.shift();
    }
  }

  backtrack(stack: Decision[]): boolean {
    while (stack.length) {
      const d = stack.pop() as Decision;
      const q = this.lq[d.l] as number;
      this.unplace(d.l);
      this.skipped[q] = false;
      while (d.alts.length) {
        const s = d.alts.shift() as number;
        if (this.feasible(q, s)) {
          this.place(d.l, s, this.roomFor(q, s));
          stack.push(d);
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Places one lesson of q by moving at most two blocking lessons elsewhere. Everything is put
   * back exactly when the moved lessons find no new home.
   */
  repair(q: number): boolean {
    const l = this.nextUnplaced(q);
    if (l < 0) return false;
    const c = this.reqClass[q] as number;
    const t = this.reqTeacher[q] as number;
    const order = Array.from({ length: this.S }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [order[i], order[j]] = [order[j] as number, order[i] as number];
    }
    for (const s of order) {
      if (t >= 0 && this.blocked[t * this.S + s]) continue;
      const out = new Set<number>();
      const a = this.classAt[c * this.S + s] as number;
      if (a >= 0) out.add(a);
      if (t >= 0) {
        const b = this.teacherAt[t * this.S + s] as number;
        if (b >= 0) out.add(b);
      }
      let roomPick = -2;
      if (this.reqType[q]) {
        roomPick = this.roomFor(q, s);
        if (roomPick === -1) {
          const suit = this.reqSuit[q] as number[];
          const r = suit[Math.floor(this.rng() * suit.length)];
          if (r === undefined || this.roomBlocked[r * this.S + s]) continue;
          const e = this.roomAt[r * this.S + s] as number;
          if (e >= 0) out.add(e);
          roomPick = r;
        }
      }
      if (out.size === 0 || out.size > 2) continue;
      if ([...out].some((e) => this.lfixed[e])) continue;
      const saved = [...out].map((e) => ({
        e,
        s: this.slotOf[e] as number,
        r: this.roomOf[e] as number,
      }));
      for (const e of out) this.unplace(e);
      if (!this.fits(c, t, s) || (roomPick >= 0 && this.roomAt[roomPick * this.S + s] !== -1)) {
        for (const x of saved) this.place(x.e, x.s, x.r);
        continue;
      }
      this.place(l, s, roomPick === -2 ? -1 : roomPick);
      const moved: number[] = [];
      let ok = true;
      for (const e of out) {
        const qe = this.lq[e] as number;
        let bestS = -1;
        let bestC = Number.POSITIVE_INFINITY;
        for (let s2 = 0; s2 < this.S; s2++)
          if (this.feasible(qe, s2)) {
            const pc = this.placeCost(qe, s2);
            if (pc < bestC) {
              bestC = pc;
              bestS = s2;
            }
          }
        if (bestS < 0) {
          ok = false;
          break;
        }
        this.place(e, bestS, this.roomFor(qe, bestS));
        moved.push(e);
      }
      if (ok) return true;
      for (const e of moved) this.unplace(e);
      this.unplace(l);
      for (const x of saved) this.place(x.e, x.s, x.r);
    }
    return false;
  }

  *fillLeftovers(deadline: number): Generator<void, void, void> {
    let progress = true;
    while (progress && performance.now() < deadline) {
      progress = false;
      for (let q = 0; q < this.Q; q++) {
        while (this.remaining(q) > 0 && performance.now() < deadline) {
          if (this.tick()) yield;
          const l = this.nextUnplaced(q);
          let s = -1;
          let bestC = Number.POSITIVE_INFINITY;
          for (let x = 0; x < this.S; x++)
            if (this.feasible(q, x)) {
              const pc = this.placeCost(q, x);
              if (pc < bestC) {
                bestC = pc;
                s = x;
              }
            }
          if (s >= 0) {
            this.place(l, s, this.roomFor(q, s));
            progress = true;
          } else if (this.repair(q)) progress = true;
          else break;
        }
      }
    }
  }

  // ── soft score ───────────────────────────────────────────────────────────
  /** Scaled by D so every term is an integer: cost / D = penalty in the weights' units. */
  teacherCost(t: number): number {
    const { D, P, S, W } = this;
    let gaps = 0;
    let over = 0;
    let notPref = 0;
    let total = 0;
    const per = new Array<number>(D).fill(0);
    for (let d = 0; d < D; d++) {
      let first = -1;
      let last = -1;
      let k = 0;
      let run = 0;
      for (let p = 0; p < P; p++) {
        const s = d * P + p;
        if (this.teacherAt[t * S + s] === -1) {
          run = 0;
          continue;
        }
        k++;
        if (first < 0) first = p;
        last = p;
        run =
          p > 0 && this.sl.adjacentNext[s - 1] && this.teacherAt[t * S + s - 1] !== -1
            ? run + 1
            : 1;
        if (run > this.comfort) over++;
        if (this.hasPref[t] && !this.pref[t * S + s]) notPref++;
      }
      if (k > 0) gaps += last - first + 1 - k;
      per[d] = k;
      total += k;
    }
    let dev = 0;
    for (let d = 0; d < D; d++) dev += Math.abs((per[d] as number) * D - total);
    return (
      D * (W.teacherGap * gaps + W.consecutive * over + W.notPreferred * notPref) +
      W.dailyBalance * dev
    );
  }
  classCost(c: number): number {
    const { D, W } = this;
    let repeats = 0;
    const per = new Array<number>(D).fill(0);
    let total = 0;
    const touched: number[] = [];
    for (const l of this.classLessons[c] as number[]) {
      const s = this.slotOf[l] as number;
      if (s < 0) continue;
      const d = (s / this.P) | 0;
      const q = this.lq[l] as number;
      per[d] = (per[d] as number) + 1;
      total++;
      const k = q * D + d;
      if (this.scratch[k] === 1 && !this.reqDouble[q]) repeats++;
      this.scratch[k] = (this.scratch[k] as number) + 1;
      touched.push(k);
    }
    for (const k of touched) this.scratch[k] = 0;
    let dev = 0;
    for (let d = 0; d < D; d++) dev += Math.abs((per[d] as number) * D - total);
    return D * W.subjectRepeat * repeats + W.dailyBalance * dev;
  }
  refreshCosts(): number {
    let sum = 0;
    for (let t = 0; t < this.T; t++) sum += this.tCost[t] = this.teacherCost(t);
    for (let c = 0; c < this.C; c++) sum += this.cCost[c] = this.classCost(c);
    return sum;
  }

  /** Full, unscaled breakdown of the current board. */
  score(): Score {
    const { D, P, S, W } = this;
    let gaps = 0;
    let over = 0;
    let notPref = 0;
    let repeats = 0;
    let dev = 0;
    for (let t = 0; t < this.T; t++) {
      let total = 0;
      const per: number[] = [];
      for (let d = 0; d < D; d++) {
        let first = -1;
        let last = -1;
        let k = 0;
        let run = 0;
        for (let p = 0; p < P; p++) {
          const s = d * P + p;
          if (this.teacherAt[t * S + s] === -1) {
            run = 0;
            continue;
          }
          k++;
          if (first < 0) first = p;
          last = p;
          run =
            p > 0 && this.sl.adjacentNext[s - 1] && this.teacherAt[t * S + s - 1] !== -1
              ? run + 1
              : 1;
          if (run > this.comfort) over++;
          if (this.hasPref[t] && !this.pref[t * S + s]) notPref++;
        }
        if (k > 0) gaps += last - first + 1 - k;
        per.push(k);
        total += k;
      }
      for (const k of per) dev += Math.abs(k - total / D);
    }
    for (let c = 0; c < this.C; c++) {
      const per = new Array<number>(D).fill(0);
      const cnt = new Map<string, number>();
      let total = 0;
      for (const l of this.classLessons[c] as number[]) {
        const s = this.slotOf[l] as number;
        if (s < 0) continue;
        const d = (s / P) | 0;
        per[d] = (per[d] as number) + 1;
        total++;
        const key = `${this.lq[l]}|${d}`;
        const n = (cnt.get(key) ?? 0) + 1;
        cnt.set(key, n);
        if (n > 1 && !this.reqDouble[this.lq[l] as number]) repeats++;
      }
      for (const k of per) dev += Math.abs(k - total / D);
    }
    const r1 = (x: number) => Math.round(x * 10) / 10;
    const penalty =
      W.teacherGap * gaps +
      W.subjectRepeat * repeats +
      W.notPreferred * notPref +
      W.consecutive * over +
      W.dailyBalance * dev;
    let placed = 0;
    for (let l = 0; l < this.L; l++) if (this.slotOf[l] !== -1) placed++;
    const quality =
      placed === 0
        ? 0
        : Math.max(0, Math.min(100, Math.round(100 - (100 * penalty) / (placed * 4))));
    return {
      penalty: r1(penalty),
      quality,
      breakdown: {
        teacherGaps: gaps,
        subjectRepeats: repeats,
        notPreferred: notPref,
        consecutive: over,
        dailyBalance: r1(dev),
      },
    };
  }

  // ── local search ─────────────────────────────────────────────────────────
  /** Swap/move local search with a cooling temperature; leaves the board on the best state seen. */
  *improve(
    deadline: number,
    maxMoves: number,
    onProgress?: (frac: number) => void,
  ): Generator<void, { moves: number; improved: number }, void> {
    let cur = this.refreshCosts();
    let best = cur;
    const bestSlot = Int32Array.from(this.slotOf);
    const bestRoom = Int32Array.from(this.roomOf);
    const movable: number[] = [];
    for (let l = 0; l < this.L; l++) if (!this.lfixed[l] && this.slotOf[l] !== -1) movable.push(l);
    let moves = 0;
    let improved = 0;
    let stale = 0;
    const T0 = this.D * 0.5;
    const startMs = performance.now();
    const span = Math.max(1, deadline - startMs);
    if (movable.length > 0 && this.S > 1) {
      while (moves < maxMoves && stale < 120_000) {
        if ((moves & 255) === 0) {
          const now = performance.now();
          if (now >= deadline) break;
          onProgress?.(Math.min(1, (now - startMs) / span));
          if (this.tick()) yield;
        }
        moves++;
        stale++;
        const frac = Math.min(1, Math.max(moves / maxMoves, (performance.now() - startMs) / span));
        const temp = T0 * (1 - frac) ** 3 + 0.05;
        const l = movable[Math.floor(this.rng() * movable.length)] as number;
        const s2 = Math.floor(this.rng() * this.S);
        const s1 = this.slotOf[l] as number;
        if (s2 === s1) continue;
        const c = this.lc[l] as number;
        const m = this.classAt[c * this.S + s2] as number;
        if (m >= 0 && (this.lfixed[m] || this.lq[m] === this.lq[l])) continue;
        const tl = this.lt[l] as number;
        const tm = m >= 0 ? (this.lt[m] as number) : -1;
        const before =
          (this.cCost[c] as number) +
          (tl >= 0 ? (this.tCost[tl] as number) : 0) +
          (tm >= 0 && tm !== tl ? (this.tCost[tm] as number) : 0);
        const r1 = this.roomOf[l] as number;
        const rm = m >= 0 ? (this.roomOf[m] as number) : -1;
        this.unplace(l);
        if (m >= 0) this.unplace(m);
        let ok = false;
        if (this.fits(c, tl, s2)) {
          const rl = this.roomFor(this.lq[l] as number, s2);
          if (rl !== -1) {
            this.place(l, s2, rl);
            if (m < 0) ok = true;
            else if (this.fits(c, tm, s1)) {
              const rm2 = this.roomFor(this.lq[m] as number, s1);
              if (rm2 !== -1) {
                this.place(m, s1, rm2);
                ok = true;
              }
            }
            if (!ok) this.unplace(l);
          }
        }
        if (!ok) {
          this.place(l, s1, r1);
          if (m >= 0) this.place(m, s2, rm);
          continue;
        }
        const nC = this.classCost(c);
        const nTl = tl >= 0 ? this.teacherCost(tl) : 0;
        const nTm = tm >= 0 && tm !== tl ? this.teacherCost(tm) : 0;
        const delta = nC + nTl + nTm - before;
        if (delta <= 0 || this.rng() < Math.exp(-delta / temp)) {
          this.cCost[c] = nC;
          if (tl >= 0) this.tCost[tl] = nTl;
          if (tm >= 0 && tm !== tl) this.tCost[tm] = nTm;
          cur += delta;
          if (delta < 0) {
            improved++;
            stale = 0;
          }
          if (cur < best) {
            best = cur;
            bestSlot.set(this.slotOf);
            bestRoom.set(this.roomOf);
          }
        } else {
          this.unplace(l);
          if (m >= 0) this.unplace(m);
          this.place(l, s1, r1);
          if (m >= 0) this.place(m, s2, rm);
        }
      }
    }
    if (best < cur) this.restore({ slot: bestSlot, room: bestRoom });
    return { moves, improved };
  }

  snapshot(): { slot: Int32Array; room: Int32Array } {
    return { slot: Int32Array.from(this.slotOf), room: Int32Array.from(this.roomOf) };
  }
  restore(snap: { slot: Int32Array; room: Int32Array }): void {
    for (let l = 0; l < this.L; l++) if (!this.lfixed[l]) this.unplace(l);
    for (let l = 0; l < this.L; l++)
      if (!this.lfixed[l] && (snap.slot[l] as number) >= 0)
        this.place(l, snap.slot[l] as number, snap.room[l] as number);
  }
}

/** The fixed lessons that no requirement mentions get a requirement of their own. */
function withFixedRequirements(input: GenInput): GenRequirement[] {
  const reqs = [...input.requirements];
  const have = new Set(reqs.map((r) => `${r.classId}|${r.subjectId}`));
  const extra = new Map<string, GenRequirement>();
  for (const f of input.fixed) {
    const key = `${f.classId}|${f.subjectId}`;
    if (have.has(key)) continue;
    const e = extra.get(key);
    if (e) e.periodsPerWeek++;
    else
      extra.set(key, {
        id: `fixed:${key}`,
        classId: f.classId,
        subjectId: f.subjectId,
        subjectName: f.subjectId,
        teacherId: f.teacherId,
        periodsPerWeek: 1,
        roomType: null,
        allowDouble: true,
      });
  }
  return [...reqs, ...extra.values()];
}

function* solveSteps(input: GenInput, opts: GenOptions): Generator<void, GenResult, void> {
  const t0 = performance.now();
  const budget = opts.timeBudgetMs ?? 15_000;
  const W: Weights = { ...DEFAULT_WEIGHTS, ...opts.weights };
  const progress = (pct: number, stage: string) => opts.onProgress?.(Math.round(pct), stage);
  progress(1, 'Checking the inputs');
  const pre = preflight(input);
  const issues: Issue[] = [...pre.issues];
  const unplaced: Unplaced[] = [];
  const cName = (id: string) => input.classes.find((c) => c.id === id)?.name ?? id;
  const tName = (id: string | null) =>
    id ? (input.teachers.find((t) => t.id === id)?.name ?? id) : 'no teacher';

  const allReqs = withFixedRequirements(input);
  // Requirements that can never be placed are reported, not solved.
  const live: GenRequirement[] = [];
  for (const r of allReqs) {
    const b = pre.blocked.get(r.id);
    if (b && r.periodsPerWeek > 0)
      unplaced.push({
        classId: r.classId,
        subjectId: r.subjectId,
        count: r.periodsPerWeek,
        reason: b.reason,
        code: b.code,
      });
    else if (!b) live.push(r);
  }
  const eng = new Engine(input, live, W, opts.comfortRun ?? 3, prng(opts.seed ?? 1));

  // Fixed lessons first.
  const fixedPlaced = new Map<number, number>();
  const failFixed = (classId: string, subjectId: string, reason: string, code: Issue['code']) => {
    issues.push({ severity: 'error', code, classId, subjectId, message: reason });
    unplaced.push({ classId, subjectId, count: 1, reason, code: 'conflict' });
  };
  const fixedList: { q: number; l: number; s: number; room: number }[] = [];
  for (const f of input.fixed) {
    const q = live.findIndex((r) => r.classId === f.classId && r.subjectId === f.subjectId);
    if (q < 0) continue; // its requirement was blocked and is already reported
    const label = `${live[q]?.subjectName} ${cName(f.classId)}`;
    const s = eng.sl.slotOf(f.day, f.periodId);
    if (s < 0) {
      failFixed(
        f.classId,
        f.subjectId,
        `${label}: the pinned slot is a break, a non-working day or unknown`,
        'fixed_invalid',
      );
      continue;
    }
    if (f.teacherId && !eng.teacherIdx.has(f.teacherId)) {
      failFixed(
        f.classId,
        f.subjectId,
        `${label}: the pinned teacher is not an active teacher of this campus`,
        'fixed_invalid',
      );
      continue;
    }
    // A lesson uses its pinned teacher, falling back to the requirement's.
    const l = eng.addLesson(q, true);
    if (f.teacherId) eng.lt[l] = eng.teacherIdx.get(f.teacherId) as number;
    fixedPlaced.set(q, (fixedPlaced.get(q) ?? 0) + 1);
    fixedList.push({ q, l, s, room: f.roomId ? (eng.roomIdx.get(f.roomId) ?? -3) : -2 });
  }
  // Movable lessons.
  for (let q = 0; q < live.length; q++) {
    const need = Math.max(
      0,
      (live[q] as GenRequirement).periodsPerWeek - (fixedPlaced.get(q) ?? 0),
    );
    if ((fixedPlaced.get(q) ?? 0) > (live[q] as GenRequirement).periodsPerWeek)
      issues.push({
        severity: 'warning',
        code: 'fixed_exceeds_requirement',
        classId: (live[q] as GenRequirement).classId,
        message: `${(live[q] as GenRequirement).subjectName} ${cName((live[q] as GenRequirement).classId)} has more pinned lessons than its ${(live[q] as GenRequirement).periodsPerWeek} periods a week.`,
      });
    for (let i = 0; i < need; i++) eng.addLesson(q, false);
  }
  eng.finishLessons();
  // Place the pinned lessons now that the board exists.
  for (const f of fixedList) {
    const r0 = live[f.q] as GenRequirement;
    const label = `${r0.subjectName} ${cName(r0.classId)}`;
    const t = eng.lt[f.l] as number;
    const c = eng.lc[f.l] as number;
    let room = f.room;
    if (room === -3) {
      failFixed(
        r0.classId,
        r0.subjectId,
        `${label}: the pinned room does not exist on this campus`,
        'fixed_invalid',
      );
      continue;
    }
    if (room === -2) room = eng.roomFor(f.q, f.s);
    else {
      const rm = input.rooms[room];
      const size = input.classes[c]?.size ?? null;
      if (
        !rm ||
        (r0.roomType && rm.type !== r0.roomType) ||
        (rm.capacity !== null && size !== null && rm.capacity < size)
      ) {
        failFixed(
          r0.classId,
          r0.subjectId,
          `${label}: the pinned room is the wrong type or too small`,
          'fixed_invalid',
        );
        continue;
      }
      if (eng.roomAt[room * eng.S + f.s] !== -1 || eng.roomBlocked[room * eng.S + f.s]) room = -1;
    }
    if (room === -1 || !eng.fits(c, t, f.s)) {
      failFixed(
        r0.classId,
        r0.subjectId,
        `${label}: the pinned lesson clashes with another lesson, the teacher's availability or a limit`,
        'fixed_clash',
      );
      continue;
    }
    eng.place(f.l, f.s, room === -2 ? -1 : room);
  }
  // Any pinned lesson that failed is no longer a lesson to place.
  for (const f of fixedList) if (eng.slotOf[f.l] === -1) eng.lfixed[f.l] = true;

  const stats = { attempts: 0, moves: 0, improvedMoves: 0 };
  const hardDeadline = t0 + budget;
  const constructDeadline = t0 + budget * 0.6;
  progress(5, 'Placing lessons');
  yield;
  let bestSnap = eng.snapshot();
  let bestMissing = Number.POSITIVE_INFINITY;
  const maxAttempts = opts.maxAttempts ?? 40;
  for (let a = 0; a < maxAttempts; a++) {
    if (a > 0) eng.unplaceAllMovable();
    eng.noise = a === 0 ? 0.2 : 0.5 + a * 0.4;
    stats.attempts++;
    yield* eng.construct(a === 0 ? 250 : 120, constructDeadline);
    yield* eng.fillLeftovers(constructDeadline);
    const missing = eng.unplacedCount() - fixedList.filter((f) => eng.slotOf[f.l] === -1).length;
    if (missing < bestMissing) {
      bestMissing = missing;
      bestSnap = eng.snapshot();
    }
    progress(5 + (45 * (a + 1)) / maxAttempts, 'Placing lessons');
    if (missing === 0 || performance.now() > constructDeadline) break;
  }
  eng.restore(bestSnap);

  progress(50, 'Improving the timetable');
  const ls = yield* eng.improve(hardDeadline, opts.maxMoves ?? 1_500_000, (f) =>
    progress(50 + 45 * f, 'Improving the timetable'),
  );
  stats.moves = ls.moves;
  stats.improvedMoves = ls.improved;
  progress(96, 'Checking the result');

  // Report what is still missing, with the reason.
  for (let q = 0; q < live.length; q++) {
    const miss = eng.remaining(q);
    if (miss === 0) continue;
    const r = live[q] as GenRequirement;
    unplaced.push({
      classId: r.classId,
      subjectId: r.subjectId,
      count: miss,
      ...diagnose(eng, q, cName, tName),
    });
  }

  const placed: PlacedLesson[] = [];
  for (let l = 0; l < eng.L; l++) {
    const s = eng.slotOf[l] as number;
    if (s < 0) continue;
    const r = live[eng.lq[l] as number] as GenRequirement;
    const t = eng.lt[l] as number;
    const rm = eng.roomOf[l] as number;
    placed.push({
      classId: r.classId,
      subjectId: r.subjectId,
      day: eng.sl.day[s] as number,
      periodId: eng.sl.periodIds[eng.sl.pIdx[s] as number] as string,
      teacherId: t >= 0 ? (input.teachers[t]?.id ?? null) : null,
      roomId: rm >= 0 ? (input.rooms[rm]?.id ?? null) : null,
      fixed: eng.lfixed[l] as boolean,
    });
  }
  placed.sort(
    (a, b) =>
      a.classId.localeCompare(b.classId) ||
      a.day - b.day ||
      eng.sl.periodIds.indexOf(a.periodId) - eng.sl.periodIds.indexOf(b.periodId),
  );
  const score = eng.score();
  const ms = Math.round(performance.now() - t0);
  progress(100, 'Done');
  return {
    status: unplaced.length === 0 ? 'complete' : 'partial',
    issues,
    placed,
    unplaced,
    score,
    stats: {
      lessons: placed.length + unplaced.reduce((n, u) => n + u.count, 0),
      placed: placed.length,
      attempts: stats.attempts,
      backtracks: eng.backtracks,
      moves: stats.moves,
      improvedMoves: stats.improvedMoves,
      ms,
    },
  };
}

/** Finds a feasible timetable, synchronously (tests, scripts). */
export function solve(input: GenInput, opts: GenOptions = {}): GenResult {
  const g = solveSteps(input, opts);
  for (;;) {
    const n = g.next();
    if (n.done) return n.value;
  }
}

/**
 * The same search, but it lets the event loop run every ~100 ms, so a job can write its progress
 * to the database (and an API process stays responsive) while a big timetable is being solved.
 */
export async function solveAsync(input: GenInput, opts: GenOptions = {}): Promise<GenResult> {
  const g = solveSteps(input, opts);
  for (;;) {
    const n = g.next();
    if (n.done) return n.value;
    await new Promise<void>((r) => setImmediate(r));
  }
}

/** Why requirement q still has lessons missing: the sentence a person can act on. */
function diagnose(
  e: Engine,
  q: number,
  cName: (id: string) => string,
  tName: (id: string | null) => string,
): { reason: string; code: Unplaced['code'] } {
  const r = e.reqs[q] as GenRequirement;
  const c = e.reqClass[q] as number;
  const t = e.reqTeacher[q] as number;
  const label = `${r.subjectName} ${cName(r.classId)}`;
  const who = tName(r.teacherId);
  let classFree = 0;
  let unavailable = 0;
  let busy = 0;
  let limit = 0;
  let teacherFree = 0;
  for (let s = 0; s < e.S; s++) {
    if (e.classAt[c * e.S + s] !== -1) continue;
    classFree++;
    if (t < 0) {
      teacherFree++;
      continue;
    }
    if (e.blocked[t * e.S + s]) unavailable++;
    else if (e.teacherAt[t * e.S + s] !== -1) busy++;
    else if (!e.teacherOk(t, s)) limit++;
    else teacherFree++;
  }
  if (classFree === 0)
    return {
      reason: `${label}: ${cName(r.classId)} has no free period left in the week`,
      code: 'class_full',
    };
  if (teacherFree === 0) {
    if (unavailable >= busy && unavailable >= limit)
      return {
        reason: `${label}: ${who} is unavailable (or teaching in another campus) whenever ${cName(r.classId)} is free`,
        code: 'teacher_unavailable',
      };
    if (busy >= limit)
      return {
        reason: `${label}: ${who} is already teaching other classes whenever ${cName(r.classId)} is free`,
        code: 'teacher_limit',
      };
    return {
      reason: `${label}: ${who} would exceed a daily, weekly or consecutive-period limit`,
      code: 'teacher_limit',
    };
  }
  if (r.roomType)
    return {
      reason: `${label}: no ${TYPE_LABEL[r.roomType]} free when ${who} and ${cName(r.classId)} are both free`,
      code: 'no_room',
    };
  return { reason: `${label}: no arrangement found within the time allowed`, code: 'budget' };
}

/** Soft score of an existing set of lessons (a draft someone edited by hand, or a test's hand-built timetable). */
export function scoreOf(input: GenInput, lessons: PlacedLesson[], opts: GenOptions = {}): Score {
  const W: Weights = { ...DEFAULT_WEIGHTS, ...opts.weights };
  const eng = new Engine(input, withFixedRequirements(input), W, opts.comfortRun ?? 3, prng(1));
  const entries: { q: number; l: number; s: number; room: number }[] = [];
  for (const x of lessons) {
    const q = eng.reqs.findIndex((r) => r.classId === x.classId && r.subjectId === x.subjectId);
    const s = eng.sl.slotOf(x.day, x.periodId);
    if (q < 0 || s < 0) continue;
    const l = eng.addLesson(q, true);
    eng.lt[l] = x.teacherId ? (eng.teacherIdx.get(x.teacherId) ?? -1) : -1;
    entries.push({ q, l, s, room: x.roomId ? (eng.roomIdx.get(x.roomId) ?? -1) : -1 });
  }
  eng.finishLessons();
  for (const e of entries) eng.place(e.l, e.s, e.room);
  return eng.score();
}
