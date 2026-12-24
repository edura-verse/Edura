import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { TtlCache } from './ttl-cache.js';

// A read-through cache for rarely changing, tenant-wide reads. Two stores behind one interface:
//   - in-process (no REDIS_URL): what Edura has always done; tests and Docker-free dev run on it;
//   - Redis/Valkey (REDIS_URL set): shared by every API process, so one process's change reaches
//     the others (blue and green API containers overlap during a release).
// Redis is an accelerator, never a dependency: any Redis error reads as a miss (the caller loads
// from the database) and is never turned into "allowed", "signed in" or an error for the caller.
//
// Invalidation without scanning: every entry belongs to a `scope` (an institution, a person) and is
// stamped with that scope's generation when written. `forget(scope)` bumps the generation, so every
// entry written before it stops matching, in every process, in one command.
//
// RULE for callers: the key must carry everything the loaded value depends on (tenant, person,
// campus, level). A cache that is keyed by the tenant alone would hand one campus's rows to another.

const KEY = 'edura:cache:v1';
/** A generation counter outlives every entry it guards (entries live minutes, never a day). */
const GEN_TTL_MS = 24 * 3600_000;
/** No entry may live longer: a lost invalidation is bounded by this. */
export const MAX_TTL_MS = 5 * 60_000;
/** In Redis mode, how long a process trusts its own copy before asking Redis again. */
const LOCAL_MS = 2_000;
const LOCAL_MAX_ENTRIES = 5_000;
/** Consecutive store failures before the store is skipped for a while (no timeout per request). */
const FAILURES_TO_OPEN = 3;
const OPEN_MS = 5_000;

/** The few things the cache needs from a store. Redis errors reject; SharedCache absorbs them. */
export interface CacheStore {
  /** True when the store lives inside this process (no second, local layer is needed). */
  readonly local: boolean;
  /** Values for `keys`, in order; null where absent or expired. */
  mget(keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  /** Adds one to a counter that is kept for `ttlMs`; returns the new value. */
  incr(key: string, ttlMs: number): Promise<number>;
  close(): Promise<void>;
  /** Resolves once the store can take commands, or after `timeoutMs`; never rejects. */
  ready?(timeoutMs: number): Promise<void>;
}

/**
 * The in-process store. Every method does its work BEFORE its first `await`, so a caller that does
 * not await `forget` (tests, fire-and-forget sites) still sees the invalidation immediately.
 */
export class MemoryStore implements CacheStore {
  readonly local = true;
  private readonly entries = new Map<string, { value: string; expiresAt: number }>();
  /** Generation counters are never evicted for room: losing one would revive stale entries. */
  private readonly counters = new Map<string, { n: number; expiresAt: number }>();

  constructor(
    private readonly maxEntries = 20_000,
    private readonly now: () => number = Date.now,
  ) {}

  async mget(keys: string[]): Promise<(string | null)[]> {
    const t = this.now();
    return keys.map((k) => {
      const c = this.counters.get(k);
      if (c) {
        if (c.expiresAt > t) return String(c.n);
        this.counters.delete(k);
        return null;
      }
      const e = this.entries.get(k);
      if (!e) return null;
      if (e.expiresAt <= t) {
        this.entries.delete(k);
        return null;
      }
      return e.value;
    });
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    this.entries.delete(key); // re-insert so Map order stays oldest-first
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: this.now() + ttlMs });
  }

  async incr(key: string, ttlMs: number): Promise<number> {
    const t = this.now();
    if (this.counters.size >= 10_000)
      for (const [k, c] of this.counters) if (c.expiresAt <= t) this.counters.delete(k);
    const cur = this.counters.get(key);
    const n = (cur && cur.expiresAt > t ? cur.n : 0) + 1;
    this.counters.set(key, { n, expiresAt: t + ttlMs });
    return n;
  }

  async close(): Promise<void> {
    this.entries.clear();
    this.counters.clear();
  }
}

/**
 * Redis (or Valkey). Built so that an outage costs nothing per request: commands fail at once while
 * disconnected (no offline queue) and never wait longer than COMMAND_TIMEOUT_MS.
 */
export class RedisStore implements CacheStore {
  readonly local = false;
  private readonly client: Redis;
  private lastLogged = 0;

  constructor(
    url: string,
    private readonly log = new Logger('SharedCache'),
  ) {
    this.client = new Redis(url, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      commandTimeout: 200,
      retryStrategy: (n) => Math.min(n * 200, 5_000),
    });
    // Without a listener an 'error' event would crash the process. The URL (it holds the
    // password) is never logged; errors are logged at most once every 30 seconds.
    this.client.on('error', (e: Error) => {
      const t = Date.now();
      if (t - this.lastLogged < 30_000) return;
      this.lastLogged = t;
      this.log.warn(`Redis unavailable, using the database: ${e.message}`);
    });
  }

  /** Commands fail while connecting (no offline queue), so boot waits a moment for the link. */
  ready(timeoutMs: number): Promise<void> {
    if (this.client.status === 'ready') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.client.off('ready', done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.client.once('ready', done);
    });
  }

  mget(keys: string[]): Promise<(string | null)[]> {
    return this.client.mget(...keys);
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    await this.client.set(key, value, 'PX', ttlMs);
  }

  async incr(key: string, ttlMs: number): Promise<number> {
    const res = await this.client.multi().incr(key).pexpire(key, ttlMs).exec();
    const first = res?.[0];
    if (!first || first[0]) throw first?.[0] ?? new Error('Redis transaction aborted');
    return Number(first[1]);
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}

/** How a value is turned into text and back (JSON unless a type needs help, e.g. a Set). */
export interface Codec<V> {
  encode(v: V): unknown;
  decode(raw: unknown): V;
}

export interface CacheOptions<V> {
  ttlMs: number;
  codec?: Codec<V>;
}

export interface CacheStats {
  hits: number;
  misses: number;
  /** Store failures absorbed (each one was answered from the database instead). */
  errors: number;
}

export class SharedCache {
  private readonly log = new Logger('SharedCache');
  private readonly inflight = new Map<string, Promise<unknown>>();
  /** Scopes whose invalidation could not be recorded: not cached here until their entries expire. */
  private readonly bypass = new Map<string, number>();
  /** Second layer, only in front of a remote store: zero round trips for a hot key. */
  private readonly near: TtlCache<{ value: unknown; until: number }> | null;
  /** Counts forget() calls: a load that overlapped one must not fill the near layer. */
  private forgets = 0;
  private failures = 0;
  private openUntil = 0;
  readonly stats: CacheStats = { hits: 0, misses: 0, errors: 0 };

  constructor(
    private readonly store: CacheStore,
    private readonly now: () => number = Date.now,
  ) {
    this.near = store.local ? null : new TtlCache(LOCAL_MS, LOCAL_MAX_ENTRIES);
  }

  /** In-process unless `REDIS_URL` is set. */
  static from(env: Pick<Env, 'REDIS_URL'>): SharedCache {
    const log = new Logger('SharedCache');
    if (!env.REDIS_URL) {
      log.log('cache: in-process (set REDIS_URL to share it between API processes)');
      return new SharedCache(new MemoryStore());
    }
    log.log('cache: Redis');
    return new SharedCache(new RedisStore(env.REDIS_URL, log));
  }

  /**
   * The cached value for `key` in `scope`, or `load()`'s result (stored for `ttlMs`). A failing
   * `load` is never cached. Concurrent misses for one key share a single load.
   */
  async getOrLoad<V>(
    scope: string,
    key: string,
    load: () => Promise<V>,
    { ttlMs, codec }: CacheOptions<V>,
  ): Promise<V> {
    if (ttlMs <= 0) return load();
    if (ttlMs > MAX_TTL_MS) throw new Error(`cache ttl above ${MAX_TTL_MS} ms`);
    if (this.skip(scope)) return load();

    const id = `${scope}|${key}`;
    const running = this.inflight.get(id);
    if (running) return running as Promise<V>;
    const p = this.read(scope, key, load, ttlMs, codec).finally(() => {
      if (this.inflight.get(id) === p) this.inflight.delete(id);
    });
    this.inflight.set(id, p);
    return p;
  }

  private async read<V>(
    scope: string,
    key: string,
    load: () => Promise<V>,
    ttlMs: number,
    codec?: Codec<V>,
  ): Promise<V> {
    const genKey = `${KEY}:g:${scope}`;
    const itemKey = `${KEY}:c:${scope}:${key}`;

    let gen = '0';
    const nearHit = this.near?.get(itemKey);
    if (nearHit && nearHit.until > this.now()) {
      // Trusted for LOCAL_MS only (or the entry's own ttl, if shorter); forget() in this process
      // drops it at once.
      this.stats.hits++;
      return nearHit.value as V;
    }
    try {
      const [g, raw] = await this.guard(() => this.store.mget([genKey, itemKey]));
      gen = g ?? '0';
      if (raw !== null && raw !== undefined) {
        const entry = parse(raw);
        if (entry && entry.g === gen) {
          const value = codec ? codec.decode(entry.v) : (entry.v as V);
          this.near?.set(itemKey, { value, until: this.now() + Math.min(LOCAL_MS, ttlMs) });
          this.stats.hits++;
          return value;
        }
      }
    } catch {
      // The store is down or slow: answer from the database and do not write back.
      this.stats.errors++;
      return load();
    }

    this.stats.misses++;
    // The generation was read BEFORE loading: a forget() during the load leaves this entry
    // stamped with an old generation, so it is never served.
    const forgetsBefore = this.forgets;
    const value = await load();
    const body = JSON.stringify({ g: gen, v: codec ? codec.encode(value) : value });
    if (this.forgets === forgetsBefore)
      this.near?.set(itemKey, { value, until: this.now() + Math.min(LOCAL_MS, ttlMs) });
    // Not awaited: the caller already has its answer. Failures only cost a later miss.
    void this.guard(() => this.store.set(itemKey, body, ttlMs)).catch(() => {
      this.stats.errors++;
    });
    return value;
  }

  /**
   * Drops everything cached under `scope`, in every process. Safe to leave un-awaited with the
   * in-process store; with Redis, await it so the next request cannot read the old value. Never
   * throws: the change it follows is already committed.
   */
  async forget(scope: string): Promise<void> {
    this.forgets++;
    for (const id of this.inflight.keys()) if (id.startsWith(`${scope}|`)) this.inflight.delete(id);
    this.near?.deletePrefix(`${KEY}:c:${scope}:`);
    try {
      await this.guard(() => this.store.incr(`${KEY}:g:${scope}`, GEN_TTL_MS));
    } catch (e) {
      // Other processes may keep serving the old value until it expires; this one will not.
      this.stats.errors++;
      this.bypass.set(scope, this.now() + MAX_TTL_MS);
      this.log.warn(`could not invalidate ${scope}: ${(e as Error).message}`);
    }
  }

  /** Waits (briefly) for the store's connection, so the first requests are already cached. */
  async ready(timeoutMs = 1_500): Promise<this> {
    await this.store.ready?.(timeoutMs);
    return this;
  }

  async close(): Promise<void> {
    this.near?.clear();
    await this.store.close();
  }

  onModuleDestroy(): Promise<void> {
    return this.close();
  }

  private skip(scope: string): boolean {
    const t = this.now();
    if (t < this.openUntil) return true;
    const until = this.bypass.get(scope);
    if (until === undefined) return false;
    if (until > t) return true;
    this.bypass.delete(scope);
    return false;
  }

  /** Counts failures; after a few in a row the store is left alone for OPEN_MS. */
  private async guard<T>(op: () => Promise<T>): Promise<T> {
    if (this.now() < this.openUntil) throw new Error('cache store paused');
    try {
      const r = await op();
      this.failures = 0;
      return r;
    } catch (e) {
      if (++this.failures >= FAILURES_TO_OPEN) {
        this.failures = 0;
        this.openUntil = this.now() + OPEN_MS;
      }
      throw e;
    }
  }
}

function parse(raw: string): { g: string; v: unknown } | null {
  try {
    const e = JSON.parse(raw) as { g?: unknown; v?: unknown };
    return typeof e.g === 'string' ? { g: e.g, v: e.v } : null;
  } catch {
    return null;
  }
}
