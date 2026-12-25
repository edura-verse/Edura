import { isIP } from 'node:net';

// ponytail: in-process counters, correct for the single pilot API node. They are deliberately NOT
// on SharedCache/Redis yet: every request is counted, so a Redis round trip would be added to every
// call, and what to do when Redis is down (fail open or closed) is a security decision. Move them
// when a second API node exists (cloud.md Part D6).
const SWEEP_AT = 10_000;

/**
 * The rate-limit key for a client IP. One IPv6 host usually holds a whole /64, so every address in
 * it shares one key; IPv4 (and IPv4-mapped IPv6) stays the full address.
 */
export function ipKey(ip: string): string {
  const bare = ip.split('%')[0] ?? ''; // drop an IPv6 zone id
  if (isIP(bare) !== 6) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped?.[1]) return mapped[1];
  const [head = '', tail] = bare.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : [];
    const size = rest.length + (rest.at(-1)?.includes('.') ? 1 : 0); // a dotted IPv4 tail is 2 groups
    groups.push(...Array(8 - groups.length - size).fill('0'), ...rest);
  }
  return `${groups
    .slice(0, 4)
    .map((g) => Number.parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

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
