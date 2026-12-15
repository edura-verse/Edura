// ponytail: in-process, like the rate limiters; correct for the single pilot API node. A second
// node needs a shared store (the spec's "Fixed constraints").
//
// The engine is pure: it never reads the clock, every method is told `now` (epoch ms).

export type Tier = 'cold' | 'warm' | 'hot' | 'burning';

export const TIER_AT = { warm: 10, hot: 30, burning: 100 } as const;
/** Failures alone never take an ip key past "hot"; only a honeypot or canary burns it. */
export const IP_CAP = 99.9;
export const BURN_SCORE = 100;
export const HALF_LIFE_MS = 30 * 60_000;
/** Wait after the Nth consecutive failure (the last entry applies from then on). */
export const COOLDOWN_MINUTES = [0, 0, 0, 1, 5, 15, 60, 240] as const;
export const BAN_BASE_MS = 15 * 60_000;
export const LOCK_BASE_MS = 60 * 60_000;
export const MAX_LOCK_MS = 24 * 3_600_000;
const IDLE_SWEEP_MS = 24 * 3_600_000;

export interface HeatRow {
  key: string;
  score: number;
  scoredAt: number;
  strikes: number;
  bans: number;
  cooldownUntil: number;
  lockedUntil: number;
  updatedAt: number;
}

/** Events that add up to a threshold reach it even after the milliseconds of decay between them. */
const SLACK = 0.01;

export const tierOf = (score: number): Tier =>
  score + SLACK >= TIER_AT.burning
    ? 'burning'
    : score + SLACK >= TIER_AT.hot
      ? 'hot'
      : score + SLACK >= TIER_AT.warm
        ? 'warm'
        : 'cold';

export const decayed = (score: number, from: number, to: number): number =>
  to <= from ? score : score * 0.5 ** ((to - from) / HALF_LIFE_MS);

/** Seconds a failed answer is held after the Nth recent failure: 2, 4, 8, 16, then 20. */
export const tarpitDelayMs = (n: number): number => Math.min(2 ** n, 20) * 1000;

export class HeatMap {
  private readonly rows = new Map<string, HeatRow>();
  private readonly dirty = new Set<string>();

  constructor(private readonly maxKeys = 50_000) {}

  get size(): number {
    return this.rows.size;
  }

  private row(key: string, now: number): HeatRow {
    let r = this.rows.get(key);
    if (!r) {
      if (this.rows.size >= this.maxKeys) this.evict(now);
      r = {
        key,
        score: 0,
        scoredAt: now,
        strikes: 0,
        bans: 0,
        cooldownUntil: 0,
        lockedUntil: 0,
        updatedAt: now,
      };
      this.rows.set(key, r);
    }
    return r;
  }

  /** Brings the score up to `now` and marks the row for the next flush. */
  private touch(r: HeatRow, now: number): void {
    r.score = decayed(r.score, r.scoredAt, now);
    r.scoredAt = now;
    r.updatedAt = now;
    this.dirty.add(r.key);
  }

  /** Drops the stalest tenth, rows with a live cooldown or lock last (key spraying cannot grow us). */
  private evict(now: number): void {
    const live = (r: HeatRow) => (r.lockedUntil > now || r.cooldownUntil > now ? 1 : 0);
    const order = [...this.rows.values()].sort(
      (a, b) => live(a) - live(b) || a.updatedAt - b.updatedAt,
    );
    for (const r of order.slice(0, Math.max(1, Math.ceil(this.maxKeys / 10)))) {
      this.rows.delete(r.key);
      this.dirty.delete(r.key);
    }
  }

  add(key: string, points: number, now: number, cap = Number.POSITIVE_INFINITY) {
    const r = this.row(key, now);
    const before = tierOf(decayed(r.score, r.scoredAt, now));
    this.touch(r, now);
    r.score = Math.min(r.score + points, Math.max(cap, r.score));
    return { before, after: tierOf(r.score), score: r.score };
  }

  burn(key: string, now: number) {
    const r = this.row(key, now);
    const before = tierOf(decayed(r.score, r.scoredAt, now));
    this.touch(r, now);
    r.score = Math.max(r.score, BURN_SCORE);
    return { before, after: tierOf(r.score) };
  }

  score(key: string, now: number): number {
    const r = this.rows.get(key);
    return r ? decayed(r.score, r.scoredAt, now) : 0;
  }

  tier(key: string, now: number): Tier {
    return tierOf(this.score(key, now));
  }

  /** One more consecutive failure; sets the cooldown for it. */
  fail(key: string, now: number): { strikes: number; cooldownUntil: number } {
    const r = this.row(key, now);
    this.touch(r, now);
    r.strikes += 1;
    const minutes = COOLDOWN_MINUTES[Math.min(r.strikes, COOLDOWN_MINUTES.length) - 1] ?? 0;
    if (minutes) r.cooldownUntil = Math.max(r.cooldownUntil, now + minutes * 60_000);
    return { strikes: r.strikes, cooldownUntil: r.cooldownUntil };
  }

  /** A success, or an administrator's reset: forget the failures and any cooldown. Locks stay. */
  clearStrikes(key: string, now: number): void {
    const r = this.rows.get(key);
    if (!r) return;
    this.touch(r, now);
    r.strikes = 0;
    r.cooldownUntil = 0;
  }

  /** An administrator's reset: the account starts cold again. Locks and bans stay. */
  cool(key: string, now: number): void {
    const r = this.rows.get(key);
    if (!r) return;
    this.touch(r, now);
    r.score = 0;
  }

  /** A ban or lock of `baseMs`, doubled for each earlier one, at most 24 h. Returns when it ends. */
  lock(key: string, baseMs: number, now: number): number {
    const r = this.row(key, now);
    this.touch(r, now);
    const ms = Math.min(baseMs * 2 ** r.bans, MAX_LOCK_MS);
    r.bans += 1;
    r.lockedUntil = Math.max(r.lockedUntil, now + ms);
    return r.lockedUntil;
  }

  lockedUntil(key: string, now: number): number {
    const r = this.rows.get(key);
    return r && r.lockedUntil > now ? r.lockedUntil : 0;
  }

  coolingUntil(key: string, now: number): number {
    const r = this.rows.get(key);
    return r && r.cooldownUntil > now ? r.cooldownUntil : 0;
  }

  takeDirty(): HeatRow[] {
    const out: HeatRow[] = [];
    for (const k of this.dirty) {
      const r = this.rows.get(k);
      if (r) out.push({ ...r });
    }
    this.dirty.clear();
    return out;
  }

  markDirty(rows: HeatRow[]): void {
    for (const r of rows) if (this.rows.has(r.key)) this.dirty.add(r.key);
  }

  load(rows: HeatRow[]): void {
    for (const r of rows) this.rows.set(r.key, { ...r });
  }

  /** Forgets rows untouched for 24 h (any cooldown or lock they had is long over). */
  sweep(now: number): number {
    let n = 0;
    for (const [k, r] of this.rows) {
      if (now - r.updatedAt >= IDLE_SWEEP_MS) {
        this.rows.delete(k);
        this.dirty.delete(k);
        n += 1;
      }
    }
    return n;
  }
}

/** Counts hits per key inside a fixed window (failures per ip in the last 15 minutes). */
export class WindowCounter {
  private readonly m = new Map<string, { n: number; resetAt: number }>();

  constructor(
    private readonly windowMs: number,
    private readonly maxKeys = 20_000,
  ) {}

  get size(): number {
    return this.m.size;
  }

  hit(key: string, now: number): number {
    if (this.m.size >= this.maxKeys) {
      for (const [k, v] of this.m) if (v.resetAt <= now) this.m.delete(k);
      // ponytail: still full of live keys (spraying): start over. Losing counts only shortens delays.
      if (this.m.size >= this.maxKeys) this.m.clear();
    }
    let e = this.m.get(key);
    if (!e || e.resetAt <= now) {
      e = { n: 0, resetAt: now + this.windowMs };
      this.m.set(key, e);
    }
    e.n += 1;
    return e.n;
  }
}

/** True once per window, when `threshold` DISTINCT ids were seen for a key (a scan, not a refresh). */
export class DistinctBurst {
  private readonly m = new Map<string, { ids: Set<string>; resetAt: number; fired: boolean }>();

  constructor(
    private readonly threshold = 20,
    private readonly windowMs = 60_000,
    private readonly maxKeys = 20_000,
  ) {}

  hit(key: string, id: string, now: number): boolean {
    if (this.m.size >= this.maxKeys) {
      for (const [k, v] of this.m) if (v.resetAt <= now) this.m.delete(k);
      if (this.m.size >= this.maxKeys) this.m.clear();
    }
    let e = this.m.get(key);
    if (!e || e.resetAt <= now) {
      e = { ids: new Set(), resetAt: now + this.windowMs, fired: false };
      this.m.set(key, e);
    }
    if (e.fired) return false;
    e.ids.add(id);
    if (e.ids.size < this.threshold) return false;
    e.fired = true;
    e.ids.clear();
    return true;
  }
}
