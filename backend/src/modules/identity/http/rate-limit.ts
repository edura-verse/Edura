// ponytail: in-process counters, correct for the single pilot API node.
// Move to Redis/shared store when a second API node exists (see cloud.md §5).
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Returns true when the call is allowed (and counts it). */
  take(key: string, now = Date.now()): boolean {
    const e = this.hits.get(key);
    if (!e || e.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    e.count += 1;
    return e.count <= this.max;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}
