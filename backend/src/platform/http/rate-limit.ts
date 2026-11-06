// ponytail: in-process counters, correct for the single pilot API node.
// Move to Redis/shared store when a second API node exists (see cloud.md Part D6).
const SWEEP_AT = 10_000;

export interface LimitResult {
  allowed: boolean;
  /** Seconds until the current window ends (for Retry-After). */
  retryAfterS: number;
}

export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Counts this call and says whether it is within the limit. */
  check(key: string, now = Date.now()): LimitResult {
    if (this.hits.size >= SWEEP_AT) this.sweep(now); // bound memory under key-spraying
    let e = this.hits.get(key);
    if (!e || e.resetAt <= now) {
      e = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, e);
    }
    e.count += 1;
    return {
      allowed: e.count <= this.max,
      retryAfterS: Math.max(1, Math.ceil((e.resetAt - now) / 1000)),
    };
  }

  take(key: string, now = Date.now()): boolean {
    return this.check(key, now).allowed;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private sweep(now: number): void {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    // still full of live keys: drop the oldest half rather than grow without bound
    if (this.hits.size >= SWEEP_AT) {
      let n = this.hits.size >> 1;
      for (const k of this.hits.keys()) {
        if (n-- <= 0) break;
        this.hits.delete(k);
      }
    }
  }
}
