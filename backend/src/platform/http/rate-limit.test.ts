import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rate-limit.js';

describe('RateLimiter', () => {
  it('allows up to max per window, then blocks with a Retry-After, then recovers', () => {
    const l = new RateLimiter(2, 1000);
    expect(l.check('k', 0).allowed).toBe(true);
    expect(l.check('k', 10).allowed).toBe(true);
    const blocked = l.check('k', 20);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterS).toBe(1);
    expect(l.check('k', 1001).allowed).toBe(true);
  });

  it('keys are independent and reset clears one', () => {
    const l = new RateLimiter(1, 1000);
    expect(l.take('a', 0)).toBe(true);
    expect(l.take('a', 1)).toBe(false);
    expect(l.take('b', 1)).toBe(true);
    l.reset('a');
    expect(l.take('a', 2)).toBe(true);
  });

  it('memory stays bounded when keys are sprayed', () => {
    const l = new RateLimiter(1, 60_000);
    for (let i = 0; i < 25_000; i++) l.check(`ip-${i}`, 0);
    const size = (l as unknown as { hits: Map<string, unknown> }).hits.size;
    expect(size).toBeLessThanOrEqual(10_001);
  });
});
