import { describe, expect, it } from 'vitest';
import {
  BAN_BASE_MS,
  DistinctBurst,
  decayed,
  HALF_LIFE_MS,
  HeatMap,
  IP_CAP,
  LOCK_BASE_MS,
  tarpitDelayMs,
  tierOf,
  WindowCounter,
} from './heat.js';
import { isPublicIp } from './public-ip.js';

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('decay and tiers', () => {
  it('halves every 30 minutes', () => {
    expect(decayed(80, T0, T0 + HALF_LIFE_MS)).toBeCloseTo(40);
    expect(decayed(80, T0, T0 + 2 * HALF_LIFE_MS)).toBeCloseTo(20);
    expect(decayed(80, T0, T0)).toBe(80);
  });

  it('cold < 10 <= warm < 30 <= hot < 100 <= burning', () => {
    expect([0, 9.9, 10, 29.9, 30, 99.9, 100].map(tierOf)).toEqual([
      'cold',
      'cold',
      'warm',
      'warm',
      'hot',
      'hot',
      'burning',
    ]);
  });

  it('add() reports the tier before and after', () => {
    const h = new HeatMap();
    expect(h.add('k', 9, T0)).toMatchObject({ before: 'cold', after: 'cold' });
    expect(h.add('k', 2, T0)).toMatchObject({ before: 'cold', after: 'warm' });
  });
});

describe('ip caps', () => {
  it('failures never take an ip key past hot, but a burn does, and the cap never lowers a burn', () => {
    const h = new HeatMap();
    for (let i = 0; i < 500; i++) h.add('ip:1.2.3.4', 5, T0, IP_CAP);
    expect(h.tier('ip:1.2.3.4', T0)).toBe('hot');
    h.burn('ip:1.2.3.4', T0);
    expect(h.tier('ip:1.2.3.4', T0)).toBe('burning');
    h.add('ip:1.2.3.4', 5, T0, IP_CAP);
    expect(h.tier('ip:1.2.3.4', T0)).toBe('burning');
  });

  it('a school morning (200 wrong passwords for known accounts) stays warm', () => {
    const h = new HeatMap();
    for (let i = 0; i < 200; i++) h.add('ip:203.0.113.5', 0.1, T0 + i * 1000, IP_CAP);
    expect(h.tier('ip:203.0.113.5', T0 + 200_000)).toBe('warm');
  });

  it('200 stale session cookies (0.05 each) stay warm too', () => {
    const h = new HeatMap();
    for (let i = 0; i < 200; i++) h.add('ip:203.0.113.6', 0.05, T0, IP_CAP);
    expect(h.tier('ip:203.0.113.6', T0)).toBe('warm');
  });
});

describe('cooldown and bans', () => {
  it('cooldown follows [0,0,0,1,5,15,60,240] minutes by consecutive failures, then clears', () => {
    const h = new HeatMap();
    const waits = Array.from({ length: 9 }, () => {
      const f = h.fail('acct:u', T0);
      return f.cooldownUntil ? Math.round((f.cooldownUntil - T0) / MIN) : 0;
    });
    expect(waits).toEqual([0, 0, 0, 1, 5, 15, 60, 240, 240]);
    expect(h.coolingUntil('acct:u', T0)).toBeGreaterThan(T0);
    expect(h.coolingUntil('acct:u', T0 + 241 * MIN)).toBe(0);
    h.clearStrikes('acct:u', T0);
    expect(h.coolingUntil('acct:u', T0)).toBe(0);
    expect(h.fail('acct:u', T0).strikes).toBe(1);
  });

  it('a ban doubles on repeat up to 24 hours', () => {
    const h = new HeatMap();
    const minutes: number[] = [];
    let now = T0;
    for (let i = 0; i < 9; i++) {
      minutes.push((h.lock('ip:x', BAN_BASE_MS, now) - now) / MIN);
      now += 25 * HOUR; // each ban is over before the next
    }
    expect(minutes).toEqual([15, 30, 60, 120, 240, 480, 960, 1440, 1440]);
  });

  it('lockedUntil reads 0 once the lock is over, and a lock leaves the cooldown alone', () => {
    const h = new HeatMap();
    const until = h.lock('acct:u', LOCK_BASE_MS, T0);
    expect(h.lockedUntil('acct:u', T0)).toBe(until);
    expect(h.lockedUntil('acct:u', until)).toBe(0);
    expect(h.coolingUntil('acct:u', T0)).toBe(0);
    h.clearStrikes('acct:u', T0);
    expect(h.lockedUntil('acct:u', T0)).toBe(until); // clearing strikes never lifts a lock
  });
});

describe('persistence shape and bounds', () => {
  it('dirty rows come out once, and load back with their ban', () => {
    const a = new HeatMap();
    a.add('ip:1', 25, T0);
    a.lock('ip:1', BAN_BASE_MS, T0);
    const rows = a.takeDirty();
    expect(rows).toHaveLength(1);
    expect(a.takeDirty()).toHaveLength(0);
    a.markDirty(rows);
    expect(a.takeDirty()).toHaveLength(1);
    const b = new HeatMap();
    b.load(rows);
    expect(b.tier('ip:1', T0)).toBe('warm');
    expect(b.lockedUntil('ip:1', T0)).toBe(T0 + BAN_BASE_MS);
  });

  it('sweeps rows untouched for 24 hours and keeps the rest', () => {
    const h = new HeatMap();
    h.add('old', 5, T0);
    h.add('new', 5, T0 + 20 * HOUR);
    expect(h.sweep(T0 + 25 * HOUR)).toBe(1);
    expect(h.score('old', T0 + 25 * HOUR)).toBe(0);
    expect(h.score('new', T0 + 25 * HOUR)).toBeGreaterThan(0);
  });

  it('key spraying cannot grow the map past its cap', () => {
    const h = new HeatMap(100);
    for (let i = 0; i < 5000; i++) h.add(`ip:${i}::/64`, 1, T0 + i);
    expect(h.size).toBeLessThanOrEqual(100);
    expect(h.score('ip:4999::/64', T0 + 5000)).toBeGreaterThan(0); // newest survive
  });
});

describe('counters', () => {
  it('tarpit delay doubles and stops at 20 s', () => {
    expect([1, 2, 3, 4, 5, 6].map(tarpitDelayMs)).toEqual([2000, 4000, 8000, 16000, 20000, 20000]);
  });

  it('WindowCounter counts inside a window and starts over after it', () => {
    const c = new WindowCounter(15 * MIN);
    expect([c.hit('a', T0), c.hit('a', T0 + 1), c.hit('b', T0)]).toEqual([1, 2, 1]);
    expect(c.hit('a', T0 + 16 * MIN)).toBe(1);
  });

  it('WindowCounter is bounded under key spraying', () => {
    const c = new WindowCounter(15 * MIN, 50);
    for (let i = 0; i < 1000; i++) c.hit(`k${i}`, T0);
    expect(c.size).toBeLessThanOrEqual(50);
  });

  it('DistinctBurst fires once a minute, at 20 distinct ids, never for one repeated id', () => {
    const b = new DistinctBurst(20, MIN);
    for (let i = 0; i < 100; i++) expect(b.hit('ip', '/same', T0)).toBe(false);
    const fired = Array.from({ length: 30 }, (_, i) => b.hit('ip2', `/p${i}`, T0));
    expect(fired.filter(Boolean)).toHaveLength(1);
    expect(fired.indexOf(true)).toBe(19);
    expect(Array.from({ length: 20 }, (_, i) => b.hit('ip2', `/q${i}`, T0 + 61_000)).at(-1)).toBe(
      true,
    );
  });
});

describe('isPublicIp', () => {
  it('refuses loopback, private, link-local, unique-local, unspecified and junk', () => {
    for (const ip of [
      '127.0.0.1',
      '::1',
      '::',
      '0.0.0.0',
      '10.1.2.3',
      '172.30.10.2',
      '192.168.0.9',
      '169.254.1.1',
      'fd00::1',
      'fe80::1',
      'fe80::1%eth0',
      '::ffff:10.0.0.1',
      'unknown',
      '',
    ])
      expect(isPublicIp(ip), ip).toBe(false);
  });

  it('accepts public addresses, documentation ranges included (tests use them)', () => {
    for (const ip of ['203.0.113.7', '8.8.8.8', '2001:db8:aa:1::1', '::ffff:203.0.113.7'])
      expect(isPublicIp(ip), ip).toBe(true);
  });
});
