import { describe, expect, it } from 'vitest';
import { TtlCache } from './ttl-cache.js';

describe('TtlCache', () => {
  it('expires entries, evicts the oldest when full, and drops by prefix', async () => {
    const c = new TtlCache<number>(1000, 2);
    c.set('t1:a', 1, 0);
    expect(c.get('t1:a', 999)).toBe(1);
    expect(c.get('t1:a', 1000)).toBeUndefined();

    c.set('t1:a', 1, 0);
    c.set('t1:b', 2, 0);
    c.set('t2:c', 3, 0); // full: t1:a goes
    expect(c.get('t1:a', 1)).toBeUndefined();
    expect(c.get('t1:b', 1)).toBe(2);

    c.deletePrefix('t1:');
    expect(c.get('t1:b', 1)).toBeUndefined();
    expect(c.get('t2:c', 1)).toBe(3);

    let loads = 0;
    const load = async () => ++loads;
    const fresh = new TtlCache<number>(60_000);
    expect(await fresh.getOrLoad('k', load)).toBe(1);
    expect(await fresh.getOrLoad('k', load)).toBe(1);
    expect(loads).toBe(1);
    await expect(fresh.getOrLoad('bad', () => Promise.reject(new Error('x')))).rejects.toThrow();
    expect(fresh.get('bad')).toBeUndefined();

    const off = new TtlCache<number>(0);
    off.set('k', 1);
    expect(off.get('k')).toBeUndefined();
  });
});
