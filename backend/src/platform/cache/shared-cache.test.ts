import { randomUUID } from 'node:crypto';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../config/env.js';
import {
  type CacheStore,
  type Codec,
  MAX_TTL_MS,
  MemoryStore,
  RedisStore,
  SharedCache,
} from './shared-cache.js';

const quiet = new Logger('test');
quiet.warn = () => {};

/** A store that behaves like a remote one (so the near layer is on) but lives in this process. */
class FakeRemote extends MemoryStore implements CacheStore {
  // biome-ignore lint/suspicious/noExplicitAny: widening a readonly literal for the test double
  readonly local: any = false;
  calls = { mget: 0, set: 0, incr: 0 };
  async mget(keys: string[]) {
    this.calls.mget++;
    return super.mget(keys);
  }
  async set(key: string, value: string, ttlMs: number) {
    this.calls.set++;
    return super.set(key, value, ttlMs);
  }
  async incr(key: string, ttlMs: number) {
    this.calls.incr++;
    return super.incr(key, ttlMs);
  }
}

/** A store whose every command fails, like Redis when it is down. */
class Broken extends MemoryStore {
  calls = 0;
  async mget(): Promise<never> {
    this.calls++;
    throw new Error('ECONNREFUSED');
  }
  async set(): Promise<never> {
    this.calls++;
    throw new Error('ECONNREFUSED');
  }
  async incr(): Promise<never> {
    this.calls++;
    throw new Error('ECONNREFUSED');
  }
}

const scope = () => `t:${randomUUID()}`;
const TTL = { ttlMs: 15_000 };

/** The behaviour every store must give. The Redis run needs TEST_REDIS_URL (a real server). */
const stores: [string, () => CacheStore][] = [['in-process', () => new MemoryStore()]];
if (process.env.TEST_REDIS_URL) {
  const url = process.env.TEST_REDIS_URL;
  stores.push(['redis', () => new RedisStore(url, quiet)]);
}

describe.each(stores)('SharedCache on %s store', (_name, make) => {
  let store: CacheStore;
  let cache: SharedCache;
  beforeEach(async () => {
    store = make();
    cache = await new SharedCache(store).ready();
  });
  afterEach(async () => cache.close());

  /** The Redis write is not awaited by design; give it a moment, then read again. */
  const settle = () => new Promise((r) => setTimeout(r, 30));

  it('loads once, then serves the cached value', async () => {
    const s = scope();
    const load = vi.fn(async () => ({ n: 1 }));
    expect(await cache.getOrLoad(s, 'k', load, TTL)).toEqual({ n: 1 });
    await settle();
    expect(await cache.getOrLoad(s, 'k', load, TTL)).toEqual({ n: 1 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps keys and scopes apart', async () => {
    const [a, b] = [scope(), scope()];
    await cache.getOrLoad(a, 'k', async () => 'A', TTL);
    await cache.getOrLoad(a, 'other', async () => 'A2', TTL);
    await cache.getOrLoad(b, 'k', async () => 'B', TTL);
    await settle();
    expect(await cache.getOrLoad(a, 'k', async () => 'x', TTL)).toBe('A');
    expect(await cache.getOrLoad(a, 'other', async () => 'x', TTL)).toBe('A2');
    expect(await cache.getOrLoad(b, 'k', async () => 'x', TTL)).toBe('B');
  });

  it('forget drops every key in that scope only', async () => {
    const [a, b] = [scope(), scope()];
    await cache.getOrLoad(a, 'k1', async () => 'old', TTL);
    await cache.getOrLoad(a, 'k2', async () => 'old', TTL);
    await cache.getOrLoad(b, 'k1', async () => 'old', TTL);
    await settle();
    await cache.forget(a);
    expect(await cache.getOrLoad(a, 'k1', async () => 'new', TTL)).toBe('new');
    expect(await cache.getOrLoad(a, 'k2', async () => 'new', TTL)).toBe('new');
    expect(await cache.getOrLoad(b, 'k1', async () => 'new', TTL)).toBe('old');
  });

  it('a change made while a value is loading is not hidden by it', async () => {
    const s = scope();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    // This load read the OLD row, and the change commits (and forget runs) before it returns.
    const slow = cache.getOrLoad(
      s,
      'k',
      async () => {
        await gate;
        return 'old';
      },
      TTL,
    );
    await settle();
    await cache.forget(s);
    release();
    expect(await slow).toBe('old'); // the caller that started before the change gets what it read
    await settle();
    // ...but nobody after the change is served that stale value.
    expect(await cache.getOrLoad(s, 'k', async () => 'new', TTL)).toBe('new');
  });

  it('shares one load between concurrent misses', async () => {
    const s = scope();
    const load = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return 'v';
    });
    const all = await Promise.all(
      Array.from({ length: 12 }, () => cache.getOrLoad(s, 'k', load, TTL)),
    );
    expect(all).toEqual(Array(12).fill('v'));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failing load, and the next call tries again', async () => {
    const s = scope();
    await expect(
      cache.getOrLoad(
        s,
        'k',
        async () => {
          throw new Error('db down');
        },
        TTL,
      ),
    ).rejects.toThrow('db down');
    expect(await cache.getOrLoad(s, 'k', async () => 'ok', TTL)).toBe('ok');
  });

  it('round-trips values through a codec (a Set survives JSON)', async () => {
    const s = scope();
    const codec: Codec<{ perms: Set<string> }> = {
      encode: (v) => ({ perms: [...v.perms] }),
      decode: (raw) => ({ perms: new Set((raw as { perms: string[] }).perms) }),
    };
    await cache.getOrLoad(s, 'k', async () => ({ perms: new Set(['a', 'b']) }), { ...TTL, codec });
    await settle();
    // A second process: no near copy, so the value really comes out of the store.
    const other = new SharedCache(store);
    const hit = await other.getOrLoad(s, 'k', async () => ({ perms: new Set(['never']) }), {
      ...TTL,
      codec,
    });
    expect(hit.perms).toBeInstanceOf(Set);
    expect([...hit.perms].sort()).toEqual(['a', 'b']);
  });

  it('an entry expires after its ttl', async () => {
    const s = scope();
    const load = vi.fn(async () => 'v');
    await cache.getOrLoad(s, 'k', load, { ttlMs: 60 });
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 120));
    await cache.getOrLoad(s, 'k', load, { ttlMs: 60 });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('refuses a ttl beyond the bound a lost invalidation is limited by', async () => {
    await expect(
      cache.getOrLoad(scope(), 'k', async () => 1, { ttlMs: MAX_TTL_MS + 1 }),
    ).rejects.toThrow(/ttl/);
  });
});

describe('two API processes sharing one store', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('a forget in one process reaches the other once its near copy is old', async () => {
    const shared = new FakeRemote(10_000, () => Date.now());
    const blue = new SharedCache(shared, () => Date.now());
    const green = new SharedCache(shared, () => Date.now());
    const s = scope();
    expect(await blue.getOrLoad(s, 'k', async () => 'v1', TTL)).toBe('v1');
    expect(await green.getOrLoad(s, 'k', async () => 'never', TTL)).toBe('v1'); // from the store

    await blue.forget(s);
    // Blue (the process that made the change) is right at once...
    expect(await blue.getOrLoad(s, 'k', async () => 'v2', TTL)).toBe('v2');
    // ...green may serve its own copy for a moment (the near window), then it is right too.
    vi.setSystemTime(Date.now() + 2_100);
    expect(await green.getOrLoad(s, 'k', async () => 'never', TTL)).toBe('v2');
  });

  it('a hot key is not fetched from the store on every call', async () => {
    const shared = new FakeRemote(10_000, () => Date.now());
    const c = new SharedCache(shared, () => Date.now());
    const s = scope();
    await c.getOrLoad(s, 'k', async () => 'v', TTL);
    shared.calls.mget = 0;
    for (let i = 0; i < 50; i++) await c.getOrLoad(s, 'k', async () => 'x', TTL);
    expect(shared.calls.mget).toBe(0);
  });
});

describe('when the store fails', () => {
  it('answers from the database every time and never throws', async () => {
    const broken = new Broken();
    const c = new SharedCache(broken);
    const s = scope();
    const load = vi.fn(async () => 'from-db');
    expect(await c.getOrLoad(s, 'k', load, TTL)).toBe('from-db');
    expect(await c.getOrLoad(s, 'k', load, TTL)).toBe('from-db');
    expect(load).toHaveBeenCalledTimes(2);
    expect(c.stats.errors).toBeGreaterThan(0);
  });

  it('forget never throws, and this process stops caching that scope', async () => {
    const flaky = new MemoryStore();
    const c = new SharedCache(flaky);
    const s = scope();
    await c.getOrLoad(s, 'k', async () => 'v1', TTL);
    flaky.incr = async () => {
      throw new Error('ECONNRESET');
    };
    await expect(c.forget(s)).resolves.toBeUndefined();
    const load = vi.fn(async () => 'v2');
    expect(await c.getOrLoad(s, 'k', load, TTL)).toBe('v2'); // not the old cached v1
    expect(await c.getOrLoad(s, 'k', load, TTL)).toBe('v2');
    expect(load).toHaveBeenCalledTimes(2); // bypassed, not cached
  });

  it('stops calling a store that keeps failing, then tries it again', async () => {
    let t = 1_000_000;
    const broken = new Broken();
    const c = new SharedCache(broken, () => t);
    const s = scope();
    for (let i = 0; i < 3; i++) await c.getOrLoad(s, `k${i}`, async () => 1, TTL);
    const before = broken.calls;
    for (let i = 0; i < 20; i++) await c.getOrLoad(s, `x${i}`, async () => 1, TTL);
    expect(broken.calls).toBe(before); // paused: no more commands, no more waiting
    t += 6_000;
    await c.getOrLoad(s, 'again', async () => 1, TTL);
    expect(broken.calls).toBeGreaterThan(before);
  });
});

describe('RedisStore with nothing listening', () => {
  it('is fast and harmless: callers just get the database answer', async () => {
    const store = new RedisStore('redis://127.0.0.1:1', quiet); // nothing listens on port 1
    const c = new SharedCache(store);
    const s = scope();
    const t0 = Date.now();
    for (let i = 0; i < 20; i++) expect(await c.getOrLoad(s, `k${i}`, async () => i, TTL)).toBe(i);
    await c.forget(s);
    expect(Date.now() - t0).toBeLessThan(1_500);
    await c.close();
  });
});

describe('REDIS_URL setting', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost/db',
    APP_ENCRYPTION_KEY: 'a-real-looking-key-for-this-test-only-000',
  };
  const prod = {
    ...base,
    NODE_ENV: 'production',
    SESSION_COOKIE_NAME: '__Host-edura_session',
    DATABASE_SSL: 'require',
  };

  it('is optional, and a blank line in .env means not set', () => {
    expect(loadEnv(base).REDIS_URL).toBeUndefined();
    expect(loadEnv({ ...base, REDIS_URL: '' }).REDIS_URL).toBeUndefined();
  });

  it('accepts redis:// and rediss:// only', () => {
    expect(loadEnv({ ...base, REDIS_URL: 'redis://localhost:6379' }).REDIS_URL).toBeTruthy();
    expect(
      loadEnv({ ...base, REDIS_URL: 'rediss://:pw@cache.example:6380' }).REDIS_URL,
    ).toBeTruthy();
    expect(() => loadEnv({ ...base, REDIS_URL: 'http://localhost:6379' })).toThrow();
    expect(() => loadEnv({ ...base, REDIS_URL: 'localhost:6379' })).toThrow();
  });

  it('needs a password in production', () => {
    expect(() => loadEnv({ ...prod, REDIS_URL: 'redis://redis:6379' })).toThrow(/password/);
    expect(loadEnv({ ...prod, REDIS_URL: 'redis://:s3cret@redis:6379' }).REDIS_URL).toBeTruthy();
    expect(loadEnv(prod).REDIS_URL).toBeUndefined(); // no Redis is still fine
  });
});

describe('shutdown', () => {
  it('closes the store when the app closes (a leaked connection would hang a deploy)', async () => {
    const store = new MemoryStore();
    const close = vi.spyOn(store, 'close');
    @Module({
      providers: [{ provide: SharedCache, useFactory: () => new SharedCache(store).ready() }],
    })
    class TestModule {}
    const ctx = await NestFactory.createApplicationContext(TestModule, { logger: false });
    await ctx.close();
    expect(close).toHaveBeenCalled();
  });
});
