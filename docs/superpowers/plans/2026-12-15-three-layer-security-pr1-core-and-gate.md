# Three-layer security, PR 1: shared core and Layer 1 (the gate)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Score every client by network and account heat, refuse banned anonymous clients, slow failed answers on hot networks, trap scanners with honeypots and decoy tokens, and put an escalating cooldown on repeated wrong passwords, all behind `SECURITY_MODE` (default `watch`: score and log, never block).

**Architecture:** A pure in-memory `HeatMap` (decay, tiers, cooldowns, bans) wrapped by one Nest service, `SecurityService`, that persists behind the map (5 s flush), raises `security.alert` log lines for Axiom, and is called from a few existing places: a new `onRequest` gate hook and an `onResponse` observer in `app.ts`, the login path in `AuthService`/`AuthController`, two token checks (MCP, public API) and a honeypot controller. No client (web or Flutter) code changes in this PR.

**Tech Stack:** NestJS 12 + Fastify 5, Drizzle ORM + drizzle-kit, PostgreSQL 18, Vitest 5 (embedded Postgres), Zod 4.

**Spec:** `docs/superpowers/specs/2026-12-15-three-layer-security-design.md` (sections "Shared core", "Layer 1", "Data model", "Fixed constraints"). Read it first; this plan implements PR 1 only. PR 2 (identity) and PR 3 (inside) get their own plans, written against the code this PR leaves.

## Global Constraints

- Work only in the worktree `~/Eduverse-security` on branch `feat/three-layer-security` (off `origin/main` 4858f98). Never touch `~/Eduverse` (the owner has uncommitted files there). Never merge to `main`; do not push or open a PR unless the owner asks.
- Run tools with `corepack pnpm` (plain `pnpm` is not on PATH). Run vitest as `TMPDIR=/var/tmp corepack pnpm exec vitest run <file>` from `backend/` (a full `/tmp` breaks embedded Postgres). The disk is nearly full: never install anything outside this worktree.
- Biome: run `corepack pnpm exec biome check --write <exact changed paths>` only on files you changed, never on a folder.
- Outside an attacker's view every refusal is `RATE_LIMITED` (429 + `Retry-After`) or `AUTH_INVALID_CREDENTIALS`. No new error codes in this PR. Tiers, thresholds and bans are never named in a response.
- `SECURITY_MODE=off|watch|on`, default `watch`. In `watch` everything is scored, logged and persisted but nobody is ever delayed, refused or locked (honeypots still answer). Only `on` enforces.
- Heat is only scored for public client addresses (`isPublicIp`). Loopback, private, link-local, unique-local and unparseable addresses are never scored; that raises one `security.alert kind=misconfig` per hour.
- Tiers: cold below 10, warm from 10, hot from 30, burning from 100. Half-life 30 minutes. An `ip:` key never exceeds 99.9 through events; only a honeypot or canary burns it (100) and bans it 15 minutes, doubling on repeat to at most 24 hours.
- Starting points. `ip:` key: wrong password for a known account 0.1, unknown account 2, wrong MFA code 1, origin rejection 5, any 429 2, invalid session cookie 0.05, 20 distinct 403/404 paths in a minute 5 (once a minute). `acct:` key: wrong password 5, wrong MFA code 8. Cooldown by consecutive failures: `[0,0,0,1,5,15,60,240]` minutes.
- Tarpit: a failed answer is held `min(2^n, 20)` seconds, `n` = failures from that ip key in the last 15 minutes, only while the ip tier is hot or burning and `SECURITY_MODE=on`; at most `TARPIT_MAX_HELD` (default 200) held at once. Successes are never held.
- New tables get `app_runtime`/`app_platform` CRUD from migration 0001's default privileges. No table may have an `institution_id` column (`backend/test/rls-inventory.test.ts` would demand tenant RLS).
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- User guide rule (repo `CLAUDE.md`): a visible change updates `docs/user-guide/build.py` in the same change and regenerates the PDF and the assistant files. This PR changes one existing guide entry (sign-in), adds no section, so `GATE` in `export-assistant.py` needs no new entry.

## Review Focus

Failure modes the spec implies that no single task's happy path would catch. Each has a test in the task that owns the code.

1. A banned IP must never block a request that carries a session cookie, nor `/healthz`; a forged cookie gets the ordinary 401 (Task 4).
2. A school morning (200 mistyped passwords for known accounts, then 200 stale cookies from one IP) leaves that IP at most warm, and a right password is never delayed even on a hot IP (Tasks 3, 6).
3. A restart must keep bans, cooldowns and decoy tokens: flush, then a fresh service instance reloads them (Task 3).
4. A private or loopback address (proxy misconfigured) is never scored, and says so only once an hour (Task 3).
5. Key spraying (thousands of random IPv6 /64 keys) cannot grow the heat map or the counters past their caps (Task 1).

## File structure

Create:

- `backend/src/platform/security/heat.ts`: pure engine. `HeatMap`, `WindowCounter`, `DistinctBurst`, `tierOf`, `decayed`, `tarpitDelayMs` and the constants. No Nest, no DB, no clock of its own (every method takes `now`).
- `backend/src/platform/security/heat.test.ts`: unit tests for the above.
- `backend/src/platform/security/public-ip.ts`: `isPublicIp(ip)`.
- `backend/src/platform/security/schema.ts`: Drizzle tables `securityState`, `securityEvents`, `canaryTokens` (picked up by `drizzle.config.ts` through the `./src/platform/**/schema.ts` glob).
- `backend/src/platform/security/security.service.ts`: `SecurityService`, the only thing the rest of the app talks to.
- `backend/src/platform/security/honeypot.controller.ts`: decoy routes.
- `database/migrations/<next>_m51_security_core.sql` plus `meta/` entries (generated).
- `backend/test/security-schema.test.ts`, `security-service.test.ts`, `security-gate.test.ts`, `security-login.test.ts`.

Modify: `backend/src/platform/config/env.ts`, `backend/src/app.module.ts`, `backend/src/app.ts`, `backend/src/modules/identity/application/auth.service.ts`, `backend/src/modules/identity/http/auth.controller.ts`, `backend/src/modules/mcp/mcp.controller.ts`, `backend/src/modules/integrations/http/public-api.controller.ts`, `backend/src/modules/people/application/people.service.ts`, `backend/src/modules/people/http/people.controller.ts`, `docs/user-guide/build.py` (and the generated guide/assistant files).

---

### Task 0: Prepare the worktree and commit the paperwork

**Files:** none changed in code.

- [ ] **Step 1: Install dependencies inside the worktree only**

```bash
cd ~/Eduverse-security && corepack pnpm install --frozen-lockfile --ignore-scripts
node scripts/hydrate-symlinks.js 2>/dev/null || true
for d in node_modules/.pnpm/@embedded-postgres+linux-x64*/node_modules/@embedded-postgres/linux-x64; do (cd "$d" && node scripts/hydrate-symlinks.js); done
```

Expected: install finishes without errors. If `scripts/hydrate-symlinks.js` is not found at the repo root, the loop's `cd` form is the one that matters (embedded Postgres otherwise fails with "Missing symlink native/lib/libecpg.so").

- [ ] **Step 2: Run one existing test to prove the setup works**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/audit-ipv6-limits.test.ts`
Expected: PASS (it boots the real app on embedded Postgres).

- [ ] **Step 3: Commit the spec and this plan**

```bash
cd ~/Eduverse-security
git add docs/superpowers/specs/2026-12-15-three-layer-security-design.md docs/superpowers/plans/2026-12-15-three-layer-security-pr1-core-and-gate.md
git commit -m "docs(security): three-layer security spec and PR 1 plan

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 1: Heat engine, public-address guard and env settings

**Files:**
- Create: `backend/src/platform/security/heat.ts`, `backend/src/platform/security/public-ip.ts`
- Test: `backend/src/platform/security/heat.test.ts`
- Modify: `backend/src/platform/config/env.ts` (after the `RATE_LIMIT_USER_WRITES_PER_MINUTE` line)

**Interfaces:**
- Produces (used by Task 3):
  - `type Tier = 'cold' | 'warm' | 'hot' | 'burning'`
  - constants `TIER_AT`, `IP_CAP` (99.9), `BURN_SCORE` (100), `HALF_LIFE_MS`, `COOLDOWN_MINUTES`, `BAN_BASE_MS` (15 min), `LOCK_BASE_MS` (60 min), `MAX_LOCK_MS` (24 h)
  - `interface HeatRow { key; score; scoredAt; strikes; bans; cooldownUntil; lockedUntil; updatedAt }` (all numbers except `key`; times are epoch ms, 0 = none)
  - `tierOf(score): Tier`, `decayed(score, from, to): number`, `tarpitDelayMs(n): number`
  - `class HeatMap(maxKeys = 50_000)`: `add(key, points, now, cap?) -> {before, after, score}`, `burn(key, now) -> {before, after}`, `score(key, now)`, `tier(key, now)`, `fail(key, now) -> {strikes, cooldownUntil}`, `clearStrikes(key, now)`, `lock(key, baseMs, now) -> lockedUntil`, `lockedUntil(key, now)` (0 when none), `coolingUntil(key, now)` (0 when none), `takeDirty() -> HeatRow[]`, `markDirty(rows)`, `load(rows)`, `sweep(now) -> number removed`, `size`
  - `class WindowCounter(windowMs, maxKeys = 20_000)`: `hit(key, now) -> count in the current window`
  - `class DistinctBurst(threshold = 20, windowMs = 60_000, maxKeys = 20_000)`: `hit(key, id, now) -> boolean` (true once per window when `threshold` distinct ids were seen)
  - `isPublicIp(ip: string): boolean`
  - env: `SECURITY_MODE: 'off'|'watch'|'on'` (default `watch`), `TARPIT_MAX_HELD: number` (default 200)

- [ ] **Step 1: Write the failing tests**

Create `backend/src/platform/security/heat.test.ts`:

```ts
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
    expect(Array.from({ length: 20 }, (_, i) => b.hit('ip2', `/q${i}`, T0 + 61_000)).at(-1)).toBe(true);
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
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run src/platform/security/heat.test.ts`
Expected: FAIL (`Cannot find module './heat.js'`).

- [ ] **Step 3: Write `public-ip.ts`**

```ts
import { BlockList, isIP } from 'node:net';

// Addresses that can never be a real visitor seen through the proxy chain. Seeing one means the
// chain is misconfigured, and scoring it would heat every user at once.
const nonPublic = new BlockList();
nonPublic.addSubnet('0.0.0.0', 8);
nonPublic.addSubnet('10.0.0.0', 8);
nonPublic.addSubnet('127.0.0.0', 8);
nonPublic.addSubnet('169.254.0.0', 16);
nonPublic.addSubnet('172.16.0.0', 12);
nonPublic.addSubnet('192.168.0.0', 16);
nonPublic.addAddress('::', 'ipv6');
nonPublic.addAddress('::1', 'ipv6');
nonPublic.addSubnet('fc00::', 7, 'ipv6');
nonPublic.addSubnet('fe80::', 10, 'ipv6');

/** Documentation ranges (203.0.113.0/24, 2001:db8::/32) count as public on purpose: tests use them. */
export function isPublicIp(ip: string): boolean {
  const bare = ip.split('%')[0] ?? '';
  const family = isIP(bare);
  if (family === 0) return false;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped?.[1]) return !nonPublic.check(mapped[1], 'ipv4');
  return !nonPublic.check(bare, family === 6 ? 'ipv6' : 'ipv4');
}
```

- [ ] **Step 4: Write `heat.ts`**

```ts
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

export const tierOf = (score: number): Tier =>
  score >= TIER_AT.burning
    ? 'burning'
    : score >= TIER_AT.hot
      ? 'hot'
      : score >= TIER_AT.warm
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
```

- [ ] **Step 5: Add the env settings**

In `backend/src/platform/config/env.ts`, right after the line `RATE_LIMIT_USER_WRITES_PER_MINUTE: ...default(60),` add:

```ts
  // Three-layer security (docs/superpowers/specs/2026-12-15-three-layer-security-design.md).
  // off = nothing scored; watch = scored, logged and stored but nobody is ever slowed, refused or
  // locked; on = enforced. Production stays on `watch` until trusted devices (PR 2) exist, because
  // the account cooldown is only safe once a known device can bypass it.
  SECURITY_MODE: z.enum(['off', 'watch', 'on']).default('watch'),
  // How many failed answers the tarpit may hold open at once; beyond it a failure is answered
  // immediately, so the trap cannot exhaust our own sockets.
  TARPIT_MAX_HELD: z.coerce.number().int().min(0).default(200),
```

- [ ] **Step 6: Run the tests, then the type check**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run src/platform/security/heat.test.ts && corepack pnpm run typecheck`
Expected: all heat tests PASS; typecheck clean.

- [ ] **Step 7: Format and commit**

```bash
cd ~/Eduverse-security
corepack pnpm exec biome check --write backend/src/platform/security/heat.ts backend/src/platform/security/heat.test.ts backend/src/platform/security/public-ip.ts backend/src/platform/config/env.ts
git add backend/src/platform/security backend/src/platform/config/env.ts
git commit -m "feat(security): heat engine, public-address guard and SECURITY_MODE settings

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Tables and migration

**Files:**
- Create: `backend/src/platform/security/schema.ts`, generated `database/migrations/00NN_m51_security_core.sql` + `meta/00NN_snapshot.json` + journal entry
- Test: `backend/test/security-schema.test.ts`

**Interfaces:**
- Produces (used by Task 3): Drizzle tables `securityState` (`key`, `score`, `scoredAt`, `strikes`, `bans`, `cooldownUntil`, `lockedUntil`, `updatedAt`), `securityEvents` (`id`, `at`, `kind`, `key`, `tier`, `userId`, `requestId`, `meta`), `canaryTokens` (`tokenHash`, `kind`, `issuedTo`, `createdAt`).

- [ ] **Step 1: Write the failing test**

Create `backend/test/security-schema.test.ts`:

```ts
import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { canaryTokens, securityEvents, securityState } from '../src/platform/security/schema.js';
import { newDb } from './fixtures.js';

const db = newDb();
afterAll(() => db.close());

it('the runtime role can use all three security tables', async () => {
  await db.global(async (tx) => {
    await tx.insert(securityState).values({ key: 'ip:schema-test', score: 3 });
    await tx.update(securityState).set({ strikes: 2 }).where(eq(securityState.key, 'ip:schema-test'));
    const [row] = await tx.select().from(securityState).where(eq(securityState.key, 'ip:schema-test'));
    expect(row?.strikes).toBe(2);
    expect(row?.cooldownUntil).toBeNull();
    await tx.delete(securityState).where(eq(securityState.key, 'ip:schema-test'));

    await tx.insert(securityEvents).values({ kind: 'test', key: 'ip:schema-test', meta: { a: 1 } });
    await tx.delete(securityEvents).where(eq(securityEvents.key, 'ip:schema-test'));

    await tx
      .insert(canaryTokens)
      .values({ tokenHash: 'h-schema-test', kind: 'mcp', issuedTo: 'ip:x' });
    await tx.delete(canaryTokens).where(eq(canaryTokens.tokenHash, 'h-schema-test'));
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-schema.test.ts`
Expected: FAIL (`Cannot find module '../src/platform/security/schema.js'`).

- [ ] **Step 3: Write the schema**

Create `backend/src/platform/security/schema.ts`:

```ts
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, real, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Platform-level tables (no tenant, no institution_id: test/rls-inventory.test.ts would then demand
// tenant RLS). Read and written through Db.global, like sessions.

/** Heat, cooldown and bans per key (`ip:<ipKey>`, `acct:<userId>`). */
export const securityState = pgTable(
  'security_state',
  {
    key: text('key').primaryKey(),
    /** The score as it was at `scored_at`; it decays from there. */
    score: real('score').notNull().default(0),
    scoredAt: timestamp('scored_at', { withTimezone: true }).notNull().defaultNow(),
    /** Consecutive failures (drives the cooldown). */
    strikes: integer('strikes').notNull().default(0),
    /** Bans and locks so far (drives the doubling). */
    bans: integer('bans').notNull().default(0),
    /** A trusted device may bypass a cooldown (PR 2). */
    cooldownUntil: timestamp('cooldown_until', { withTimezone: true }),
    /** A lock or ban is never bypassed. */
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('security_state_updated_idx').on(t.updatedAt)],
);

/** One row per tier change, ban, cooldown, honeypot and canary hit. Swept after 90 days. */
export const securityEvents = pgTable(
  'security_events',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    tier: text('tier'),
    userId: uuid('user_id'),
    requestId: text('request_id'),
    /** Never a password, token or code. An institute id, when there is one, lives here. */
    meta: jsonb('meta'),
  },
  (t) => [index('security_events_at_idx').on(t.at)],
);

/** Hashes of decoy tokens handed to scanners; using one later burns the client. */
export const canaryTokens = pgTable('canary_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  kind: text('kind').notNull(),
  /** The ip key the decoy was given to: names the leak. */
  issuedTo: text('issued_to').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
```

- [ ] **Step 4: Generate the migration**

```bash
cd ~/Eduverse-security/backend && corepack pnpm run db:generate -- --name=m51_security_core
git status --short ../database
```

Expected: one new `database/migrations/00NN_m51_security_core.sql` (NN = 59 while main ends at 0058), a new `meta/00NN_snapshot.json` and one added entry in `meta/_journal.json`. Open the SQL: it must contain exactly `CREATE TABLE "canary_tokens"`, `"security_events"`, `"security_state"` and their two indexes, nothing else. If it contains anything unrelated (schema drift), stop and report instead of committing it. Check the new journal entry's `when` is larger than `1797200000000` (drizzle skips migrations older than the newest applied one). Note for the hand-over: PR #137 also uses 0059..0068; whichever PR merges second renumbers (rename files, bump `idx`, keep `when` increasing).

- [ ] **Step 5: Run the schema test and the RLS inventory test**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-schema.test.ts test/rls-inventory.test.ts`
Expected: both PASS (the global setup applies every migration to a fresh database).

- [ ] **Step 6: Format and commit**

```bash
cd ~/Eduverse-security
corepack pnpm exec biome check --write backend/src/platform/security/schema.ts backend/test/security-schema.test.ts
git add backend/src/platform/security/schema.ts backend/test/security-schema.test.ts database/migrations
git commit -m "feat(security): security_state, security_events and canary_tokens tables

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: SecurityService (scoring, persistence, canaries, tarpit)

**Files:**
- Create: `backend/src/platform/security/security.service.ts`
- Test: `backend/test/security-service.test.ts`
- Modify: `backend/src/app.module.ts` (add `SecurityService` to `providers`, next to `RateLimits`)

**Interfaces:**
- Consumes: everything from Task 1 and 2; `Db` (`db.global(fn)`), `ENV`, `ipKey` from `platform/http/rate-limit.ts`, `TtlCache` from `platform/cache/ttl-cache.ts`.
- Produces (used by Tasks 4 to 6):
  - `type IpEvent = 'wrongPassword' | 'unknownAccount' | 'mfaWrong' | 'origin' | 'rateLimited' | 'badSession' | 'probe'`
  - `type CanaryKind = 'mcp' | 'api_key'`; `export const CANARY_PREFIX: Record<CanaryKind, string>` (`edura_mcp_`, `edura_sk_`)
  - `class SecurityService` (`@Injectable`, `OnModuleInit`, `OnModuleDestroy`), constructor `(db: Db, env: Env)`:
    - test seams: `now: () => number` (default `Date.now`), `sleep: (ms: number) => Promise<void>`
    - `mode`, `enforcing` (true only when `SECURITY_MODE=on`)
    - `ipEvent(ip: string, kind: IpEvent): void`
    - `loginFailed(ip: string, userId: string | null, why: 'password' | 'unknown' | 'mfa'): void`
    - `loginSucceeded(userId: string): void`, `clearAccount(userId: string): void`
    - `accountBlocked(userId: string): boolean` (cooldown or lock live; always false unless enforcing)
    - `banRemainingS(ip: string): number` (0 when none, or not enforcing, or the address is not public)
    - `delayFailure(ip: string): Promise<void>`; `decoyDelay(): Promise<void>`
    - `honeypotHit(ip: string, path: string, kind: CanaryKind): string` (returns the decoy token)
    - `isCanary(token: string): boolean`; `checkCanary(ip: string, token: string): boolean` (true = it was a decoy, the client is burned)
    - `observe(ip: string, r: { status: number; hasSession: boolean; path: string }): void`
    - `score(key: string): number`, `tier(key: string): Tier`
    - `flush()`, `load()`, `sweep()`: `Promise<void>`

- [ ] **Step 1: Write the failing tests**

Create `backend/test/security-service.test.ts`:

```ts
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_KEY_PREFIX } from '../src/modules/integrations/application/api-keys.js';
import { MCP_TOKEN_PREFIX } from '../src/modules/identity/application/sessions.service.js';
import { Logger } from '@nestjs/common';
import { CANARY_PREFIX, SecurityService } from '../src/platform/security/security.service.js';
import { canaryTokens, securityEvents, securityState } from '../src/platform/security/schema.js';
import { newDb, testEnv } from './fixtures.js';

// The service on its own, against the real database, with a clock and a sleep we control. Every
// test uses its own ip so state left in the shared test database never leaks between tests.
const db = newDb();
afterAll(() => db.close());

const T0 = 1_800_000_000_000;
const MIN = 60_000;
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

function make(mode: 'off' | 'watch' | 'on' = 'on', env: Record<string, string> = {}) {
  const s = new SecurityService(db, testEnv({ SECURITY_MODE: mode, ...env }));
  let t = T0;
  const slept: number[] = [];
  s.now = () => t;
  s.sleep = async (ms) => {
    slept.push(ms);
  };
  return { s, slept, advance: (ms: number) => (t += ms) };
}
const alerts = (kind: string) =>
  warn.mock.calls.filter((c) => String(c[0]).includes(`security.alert kind=${kind} `));

it('the decoy prefixes are the real token prefixes', () => {
  expect(CANARY_PREFIX.mcp).toBe(MCP_TOKEN_PREFIX);
  expect(CANARY_PREFIX.api_key).toBe(API_KEY_PREFIX);
});

describe('modes', () => {
  it('off scores nothing', () => {
    const { s } = make('off');
    s.ipEvent('203.0.113.10', 'unknownAccount');
    s.honeypotHit('203.0.113.10', '/v1/admin/backup', 'mcp');
    expect(s.score('ip:203.0.113.10')).toBe(0);
  });

  it('watch scores and logs but never enforces', async () => {
    const { s, slept } = make('watch');
    s.honeypotHit('203.0.113.11', '/v1/admin/backup', 'mcp');
    expect(s.tier('ip:203.0.113.11')).toBe('burning');
    expect(s.banRemainingS('203.0.113.11')).toBe(0);
    for (let i = 0; i < 8; i++) s.loginFailed('203.0.113.11', 'u-watch', 'password');
    expect(s.accountBlocked('u-watch')).toBe(false);
    for (let i = 0; i < 20; i++) s.ipEvent('203.0.113.12', 'unknownAccount');
    await s.delayFailure('203.0.113.12');
    expect(slept).toEqual([]);
    expect(alerts('honeypot')).toHaveLength(1);
  });
});

describe('bans', () => {
  it('a honeypot bans the ip key for 15 minutes, doubling on repeat', () => {
    const { s, advance } = make();
    s.honeypotHit('203.0.113.20', '/v1/admin/backup', 'mcp');
    expect(s.banRemainingS('203.0.113.20')).toBe(900);
    advance(15 * MIN + 1000);
    expect(s.banRemainingS('203.0.113.20')).toBe(0);
    s.honeypotHit('203.0.113.20', '/v1/admin/backup', 'mcp');
    expect(s.banRemainingS('203.0.113.20')).toBe(1800);
  });

  it('every address of one IPv6 /64 shares the ban', () => {
    const { s } = make();
    s.honeypotHit('2001:db8:aa:21::1', '/v1/debug/env', 'api_key');
    expect(s.banRemainingS('2001:db8:aa:21::ffff')).toBeGreaterThan(0);
    expect(s.banRemainingS('2001:db8:aa:22::1')).toBe(0);
  });
});

describe('private addresses', () => {
  it('are never scored, and the misconfiguration is reported once an hour', () => {
    const { s, advance } = make();
    for (let i = 0; i < 5; i++) s.ipEvent('127.0.0.1', 'unknownAccount');
    s.honeypotHit('10.0.0.5', '/v1/admin/backup', 'mcp');
    expect(s.score('ip:127.0.0.1')).toBe(0);
    expect(s.banRemainingS('10.0.0.5')).toBe(0);
    expect(alerts('misconfig')).toHaveLength(1);
    advance(61 * MIN);
    s.ipEvent('127.0.0.1', 'unknownAccount');
    expect(alerts('misconfig')).toHaveLength(2);
  });
});

describe('shared school network', () => {
  it('200 wrong passwords for known accounts leave the ip warm, and nobody is slowed', async () => {
    const { s, slept } = make();
    for (let i = 0; i < 200; i++) s.loginFailed('203.0.113.30', `user-${i}`, 'password');
    expect(s.tier('ip:203.0.113.30')).toBe('warm');
    await s.delayFailure('203.0.113.30');
    expect(slept).toEqual([]);
  });
});

describe('tarpit', () => {
  it('holds failures on a hot ip, doubling, and never beyond the cap', async () => {
    const { s, slept } = make();
    for (let i = 0; i < 15; i++) s.ipEvent('203.0.113.40', 'unknownAccount'); // 15 x 2 = 30: hot
    expect(s.tier('ip:203.0.113.40')).toBe('hot');
    await s.delayFailure('203.0.113.40');
    await s.delayFailure('203.0.113.40');
    expect(slept).toEqual([2000, 4000]);
  });

  it('answers at once when too many are already held', async () => {
    const { s } = make('on', { TARPIT_MAX_HELD: '1' });
    for (let i = 0; i < 15; i++) s.ipEvent('203.0.113.41', 'unknownAccount');
    const release: (() => void)[] = [];
    s.sleep = () => new Promise<void>((r) => release.push(r));
    const first = s.delayFailure('203.0.113.41');
    await s.delayFailure('203.0.113.41'); // beyond the cap: returns without sleeping
    expect(release).toHaveLength(1);
    release[0]?.();
    await first;
  });

  it('TARPIT_MAX_HELD=0 turns the tarpit off', async () => {
    const { s, slept } = make('on', { TARPIT_MAX_HELD: '0' });
    for (let i = 0; i < 15; i++) s.ipEvent('203.0.113.42', 'unknownAccount');
    await s.delayFailure('203.0.113.42');
    expect(slept).toEqual([]);
  });
});

describe('account cooldown', () => {
  it('starts at the 4th consecutive failure, lifts by itself, and a success clears the count', () => {
    const { s, advance } = make();
    for (let i = 0; i < 3; i++) s.loginFailed('203.0.113.50', 'u-cool', 'password');
    expect(s.accountBlocked('u-cool')).toBe(false);
    s.loginFailed('203.0.113.50', 'u-cool', 'password');
    expect(s.accountBlocked('u-cool')).toBe(true);
    advance(61_000);
    expect(s.accountBlocked('u-cool')).toBe(false);
    s.loginSucceeded('u-cool');
    for (let i = 0; i < 3; i++) s.loginFailed('203.0.113.50', 'u-cool', 'password');
    expect(s.accountBlocked('u-cool')).toBe(false); // the count restarted at the success
  });

  it('a wrong MFA code heats the account by 8 and the ip by 1; an unknown account only the ip', () => {
    const { s } = make();
    s.loginFailed('203.0.113.51', 'u-mfa', 'mfa');
    expect(s.score('acct:u-mfa')).toBeCloseTo(8, 1);
    expect(s.score('ip:203.0.113.51')).toBeCloseTo(1, 1);
    s.loginFailed('203.0.113.52', null, 'unknown');
    expect(s.score('ip:203.0.113.52')).toBeCloseTo(2, 1);
  });

  it('an administrator reset clears the cooldown', () => {
    const { s } = make();
    for (let i = 0; i < 4; i++) s.loginFailed('203.0.113.53', 'u-reset', 'password');
    expect(s.accountBlocked('u-reset')).toBe(true);
    s.clearAccount('u-reset');
    expect(s.accountBlocked('u-reset')).toBe(false);
  });
});

describe('observe', () => {
  it('counts a 429 as 2, a stale cookie as 0.05, and 20 distinct 404s as 5 once a minute', () => {
    const { s } = make();
    const ip = '203.0.113.60';
    s.observe(ip, { status: 429, hasSession: false, path: '/v1/x' });
    s.observe(ip, { status: 401, hasSession: true, path: '/v1/auth/me' });
    s.observe(ip, { status: 401, hasSession: false, path: '/v1/auth/me' }); // no cookie: nothing
    s.observe(ip, { status: 401, hasSession: true, path: '/v1/auth/login' }); // login has its own
    expect(s.score(`ip:${ip}`)).toBeCloseTo(2.05, 2);
    for (let i = 0; i < 25; i++)
      s.observe(ip, { status: 404, hasSession: false, path: `/v1/nope-${i}` });
    expect(s.score(`ip:${ip}`)).toBeCloseTo(7.05, 1);
  });
});

describe('decoy tokens', () => {
  it('are shaped like real ones, reused for one ip, and burn whoever uses them', () => {
    const { s } = make();
    const a = s.honeypotHit('203.0.113.70', '/v1/admin/backup', 'mcp');
    const again = s.honeypotHit('203.0.113.70', '/v1/debug/env', 'mcp');
    const other = s.honeypotHit('203.0.113.71', '/v1/admin/backup', 'api_key');
    expect(a.startsWith(CANARY_PREFIX.mcp)).toBe(true);
    expect(other.startsWith(CANARY_PREFIX.api_key)).toBe(true);
    expect(again).toBe(a);
    expect(s.isCanary(a)).toBe(true);
    expect(s.isCanary(`${CANARY_PREFIX.mcp}not-a-decoy`)).toBe(false);
    expect(s.checkCanary('203.0.113.72', 'whatever')).toBe(false);
    expect(s.checkCanary('203.0.113.72', a)).toBe(true);
    expect(s.banRemainingS('203.0.113.72')).toBe(900);
    expect(alerts('canary')).toHaveLength(1);
  });
});

describe('persistence', () => {
  const ip = '203.0.113.80';
  it('a flushed ban, cooldown and decoy survive a restart', async () => {
    const uid = randomUUID(); // security_events.user_id is a uuid column
    const { s: a } = make();
    a.now = () => Date.now(); // real time: the rows stay in the shared test database
    const token = a.honeypotHit(ip, '/v1/admin/backup', 'mcp');
    for (let i = 0; i < 4; i++) a.loginFailed(ip, uid, 'password');
    await a.flush();
    await new Promise((r) => setTimeout(r, 50)); // the decoy row is written without waiting

    const { s: b } = make();
    b.now = () => Date.now();
    await b.load();
    expect(b.banRemainingS(ip)).toBeGreaterThan(0);
    expect(b.accountBlocked(uid)).toBe(true);
    expect(b.isCanary(token)).toBe(true);

    const keys = [`ip:${ip}`, `acct:${uid}`];
    await db.global(async (tx) => {
      await tx.delete(securityState).where(inArray(securityState.key, keys));
      await tx.delete(securityEvents).where(inArray(securityEvents.key, keys));
      await tx.delete(canaryTokens).where(eq(canaryTokens.issuedTo, `ip:${ip}`));
    });
  });

  it('events and a security.alert line are written for a tier change', async () => {
    const { s } = make();
    s.now = () => Date.now();
    for (let i = 0; i < 6; i++) s.ipEvent('203.0.113.81', 'origin'); // 30: cold -> warm -> hot
    expect(alerts('tier').length).toBeGreaterThanOrEqual(2);
    await s.flush();
    const rows = await db.global((tx) =>
      tx.select().from(securityEvents).where(eq(securityEvents.key, 'ip:203.0.113.81')),
    );
    expect(rows.map((r) => r.tier)).toEqual(expect.arrayContaining(['warm', 'hot']));
    await db.global((tx) => tx.delete(securityEvents).where(eq(securityEvents.key, 'ip:203.0.113.81')));
  });

  it('sweep forgets state untouched for a day and events older than 90 days', async () => {
    const { s } = make();
    s.now = () => Date.now();
    const old = new Date(Date.now() - 25 * 3_600_000);
    const ancient = new Date(Date.now() - 91 * 86_400_000);
    await db.global(async (tx) => {
      await tx.insert(securityState).values({ key: 'ip:sweep-old', score: 5, updatedAt: old });
      await tx.insert(securityEvents).values({ kind: 'test', key: 'ip:sweep-old', at: ancient });
      await tx.insert(securityEvents).values({ kind: 'test', key: 'ip:sweep-new' });
    });
    await s.sweep();
    const left = await db.global(async (tx) => ({
      state: await tx.select().from(securityState).where(eq(securityState.key, 'ip:sweep-old')),
      old: await tx.select().from(securityEvents).where(eq(securityEvents.key, 'ip:sweep-old')),
      fresh: await tx.select().from(securityEvents).where(eq(securityEvents.key, 'ip:sweep-new')),
    }));
    expect(left.state).toHaveLength(0);
    expect(left.old).toHaveLength(0);
    expect(left.fresh).toHaveLength(1);
    await db.global((tx) => tx.delete(securityEvents).where(eq(securityEvents.key, 'ip:sweep-new')));
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-service.test.ts`
Expected: FAIL (`Cannot find module '../src/platform/security/security.service.js'`).

- [ ] **Step 3: Write the service**

Create `backend/src/platform/security/security.service.ts`:

```ts
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { gt, lt, or, sql } from 'drizzle-orm';
import { TtlCache } from '../cache/ttl-cache.js';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { Db } from '../db/db.js';
import { ipKey } from '../http/rate-limit.js';
import {
  BAN_BASE_MS,
  DistinctBurst,
  HeatMap,
  type HeatRow,
  IP_CAP,
  type Tier,
  tarpitDelayMs,
  WindowCounter,
} from './heat.js';
import { isPublicIp } from './public-ip.js';
import { canaryTokens, securityEvents, securityState } from './schema.js';

/** Decoys look like the real thing. Pinned equal to the real prefixes by test/security-service.test.ts. */
export const CANARY_PREFIX = { mcp: 'edura_mcp_', api_key: 'edura_sk_' } as const;
export type CanaryKind = keyof typeof CANARY_PREFIX;

export type IpEvent =
  | 'wrongPassword'
  | 'unknownAccount'
  | 'mfaWrong'
  | 'origin'
  | 'rateLimited'
  | 'badSession'
  | 'probe';

// Starting guesses, tuned in `watch` mode on real traffic (spec decision 5). A school morning of 200
// mistyped passwords must stay below "hot" (30), hence the tiny wrongPassword and badSession values.
const IP_POINTS: Record<IpEvent, number> = {
  wrongPassword: 0.1,
  unknownAccount: 2,
  mfaWrong: 1,
  origin: 5,
  rateLimited: 2,
  badSession: 0.05,
  probe: 5,
};
const ACCT_POINTS = { password: 5, mfa: 8 } as const;

const FLUSH_MS = 5_000;
const SWEEP_MS = 3_600_000;
const DAY_MS = 86_400_000;
const EVENT_KEEP_MS = 90 * DAY_MS;
const EVENT_QUEUE_MAX = 1000;
const CANARY_MAX = 10_000;
const DECOY_DELAY_MS = 1_500;
const MISCONFIG_EVERY_MS = 3_600_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

interface QueuedEvent {
  at: number;
  kind: string;
  key: string;
  tier: Tier | null;
  userId: string | null;
  meta: Record<string, unknown>;
}

const toDb = (r: HeatRow) => ({
  key: r.key,
  score: r.score,
  scoredAt: new Date(r.scoredAt),
  strikes: r.strikes,
  bans: r.bans,
  cooldownUntil: r.cooldownUntil ? new Date(r.cooldownUntil) : null,
  lockedUntil: r.lockedUntil ? new Date(r.lockedUntil) : null,
  updatedAt: new Date(r.updatedAt),
});

/**
 * The one door to the security core (spec 2026-12-15-three-layer-security-design.md).
 * The in-memory HeatMap is the read source; rows are written behind it every few seconds.
 * `watch` scores, logs and stores everything but never slows, refuses or locks anyone.
 */
@Injectable()
export class SecurityService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('security');
  private readonly heat = new HeatMap();
  private readonly failures = new WindowCounter(15 * 60_000);
  private readonly probes = new DistinctBurst();
  /** hash -> the ip key the decoy was given to. */
  private readonly canaries = new Map<string, string>();
  private readonly decoys = new TtlCache<string>(3_600_000);
  private events: QueuedEvent[] = [];
  private held = 0;
  private lastMisconfig = 0;
  private timers: NodeJS.Timeout[] = [];

  /** Test seams: a clock and a sleep the tests control. */
  now: () => number = () => Date.now();
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get mode(): Env['SECURITY_MODE'] {
    return this.env.SECURITY_MODE;
  }
  get enforcing(): boolean {
    return this.env.SECURITY_MODE === 'on';
  }

  score(key: string): number {
    return this.heat.score(key, this.now());
  }
  tier(key: string): Tier {
    return this.heat.tier(key, this.now());
  }

  // ---------------------------------------------------------------- scoring

  private alert(
    kind: string,
    key: string,
    tier: Tier | null,
    meta: Record<string, unknown> = {},
    userId: string | null = null,
  ): void {
    if (this.mode === 'off') return;
    const extra = Object.keys(meta).length ? ` meta=${JSON.stringify(meta)}` : '';
    this.log.warn(`security.alert kind=${kind} key=${key} tier=${tier ?? '-'} mode=${this.mode}${extra}`);
    if (this.events.length >= EVENT_QUEUE_MAX) this.events.shift();
    this.events.push({ at: this.now(), kind, key, tier, userId, meta });
  }

  private bump(key: string, points: number, cap?: number, userId?: string): void {
    const r = this.heat.add(key, points, this.now(), cap);
    if (r.after !== r.before) this.alert('tier', key, r.after, {}, userId ?? null);
  }

  /** Only public addresses are scored. A private one means the proxy chain is misconfigured. */
  private scorable(ip: string): boolean {
    if (isPublicIp(ip)) return true;
    const now = this.now();
    if (now - this.lastMisconfig >= MISCONFIG_EVERY_MS) {
      this.lastMisconfig = now;
      this.alert('misconfig', 'ip:private', null, {
        note: 'client address is private or loopback: check TRUSTED_PROXIES and the web proxy',
      });
    }
    return false;
  }

  ipEvent(ip: string, kind: IpEvent): void {
    if (this.mode === 'off' || !this.scorable(ip)) return;
    this.bump(`ip:${ipKey(ip)}`, IP_POINTS[kind], IP_CAP);
  }

  /** `unknown` = no such account (or none with a password): only the network is heated. */
  loginFailed(ip: string, userId: string | null, why: 'password' | 'unknown' | 'mfa'): void {
    if (this.mode === 'off') return;
    this.ipEvent(ip, why === 'unknown' ? 'unknownAccount' : why === 'mfa' ? 'mfaWrong' : 'wrongPassword');
    if (!userId) return;
    const key = `acct:${userId}`;
    const now = this.now();
    this.bump(key, why === 'mfa' ? ACCT_POINTS.mfa : ACCT_POINTS.password, undefined, userId);
    const f = this.heat.fail(key, now);
    if (f.cooldownUntil > now)
      this.alert('cooldown', key, this.heat.tier(key, now), {
        strikes: f.strikes,
        minutes: Math.round((f.cooldownUntil - now) / 60_000),
      }, userId);
  }

  loginSucceeded(userId: string): void {
    if (this.mode !== 'off') this.heat.clearStrikes(`acct:${userId}`, this.now());
  }

  /** An administrator gave the person a new temporary password: the wait is over. */
  clearAccount(userId: string): void {
    this.loginSucceeded(userId);
  }

  observe(ip: string, r: { status: number; hasSession: boolean; path: string }): void {
    if (this.mode === 'off') return;
    if (r.status === 429) return this.ipEvent(ip, 'rateLimited');
    // Sign-in has its own events; and a cookie the browser still sends after it expired is normal.
    if (r.status === 401 && r.hasSession && !r.path.startsWith('/v1/auth/login'))
      return this.ipEvent(ip, 'badSession');
    if ((r.status === 403 || r.status === 404) && isPublicIp(ip))
      if (this.probes.hit(ipKey(ip), r.path, this.now())) this.ipEvent(ip, 'probe');
  }

  // ---------------------------------------------------------------- enforcement (only in `on`)

  accountBlocked(userId: string): boolean {
    if (!this.enforcing) return false;
    const key = `acct:${userId}`;
    const now = this.now();
    return this.heat.coolingUntil(key, now) > 0 || this.heat.lockedUntil(key, now) > 0;
  }

  /** Seconds a banned address must wait; 0 = not banned (or not enforcing). */
  banRemainingS(ip: string): number {
    if (!this.enforcing || !isPublicIp(ip)) return 0;
    const now = this.now();
    const until = this.heat.lockedUntil(`ip:${ipKey(ip)}`, now);
    return until ? Math.max(1, Math.ceil((until - now) / 1000)) : 0;
  }

  private async hold(ms: number): Promise<void> {
    if (!this.enforcing || this.held >= this.env.TARPIT_MAX_HELD) return;
    this.held += 1;
    try {
      await this.sleep(ms);
    } finally {
      this.held -= 1;
    }
  }

  /** Holds a FAILED answer on a hot network. Call it only on failures: successes are never slowed. */
  async delayFailure(ip: string): Promise<void> {
    if (!this.enforcing || !isPublicIp(ip)) return;
    const key = `ip:${ipKey(ip)}`;
    const now = this.now();
    const n = this.failures.hit(key, now);
    const tier = this.heat.tier(key, now);
    if (tier === 'hot' || tier === 'burning') await this.hold(tarpitDelayMs(n));
  }

  async decoyDelay(): Promise<void> {
    await this.hold(DECOY_DELAY_MS);
  }

  // ---------------------------------------------------------------- honeypots and decoy tokens

  private burnIp(ip: string, kind: string, meta: Record<string, unknown>): void {
    if (this.mode === 'off' || !this.scorable(ip)) return;
    const key = `ip:${ipKey(ip)}`;
    const now = this.now();
    this.heat.burn(key, now);
    const until = this.heat.lock(key, BAN_BASE_MS, now);
    this.alert(kind, key, 'burning', { ...meta, bannedUntil: new Date(until).toISOString() });
  }

  /** A scanner touched a decoy route: burn and ban its address, hand back a decoy token. */
  honeypotHit(ip: string, path: string, kind: CanaryKind): string {
    const key = `ip:${ipKey(ip)}`;
    this.burnIp(ip, 'honeypot', { path: path.slice(0, 80) });
    const reuse = this.decoys.get(`${kind}:${key}`, this.now());
    if (reuse) return reuse;
    const token = CANARY_PREFIX[kind] + randomBytes(32).toString('base64url');
    // Past the cap the token is just random: it is no longer registered, which only costs us the catch.
    if (this.canaries.size < CANARY_MAX) {
      const hash = sha256(token);
      this.canaries.set(hash, key);
      void this.db
        .global((tx) => tx.insert(canaryTokens).values({ tokenHash: hash, kind, issuedTo: key }))
        .catch((e: Error) => this.log.error(`decoy token not stored: ${e.message}`));
    }
    this.decoys.set(`${kind}:${key}`, token, this.now());
    return token;
  }

  isCanary(token: string): boolean {
    return this.canaries.has(sha256(token));
  }

  /** True when `token` is a decoy we handed out: the caller burns it like a honeypot hit. */
  checkCanary(ip: string, token: string): boolean {
    const issuedTo = this.canaries.get(sha256(token));
    if (issuedTo === undefined) return false;
    this.burnIp(ip, 'canary', { issuedTo });
    return true;
  }

  // ---------------------------------------------------------------- persistence

  async onModuleInit(): Promise<void> {
    if (this.mode === 'off') return;
    await this.load().catch((e: Error) => this.log.error(`security state not loaded: ${e.message}`));
    if (this.env.NODE_ENV === 'test') return; // tests flush and sweep by hand
    this.timers = [
      setInterval(() => void this.flush(), FLUSH_MS),
      setInterval(() => void this.sweep().catch(() => undefined), SWEEP_MS),
    ];
    for (const t of this.timers) t.unref();
  }

  async onModuleDestroy(): Promise<void> {
    for (const t of this.timers) clearInterval(t);
    await this.flush().catch(() => undefined);
  }

  async load(): Promise<void> {
    const at = new Date(this.now());
    const { rows, tokens } = await this.db.global(async (tx) => ({
      rows: await tx
        .select()
        .from(securityState)
        .where(
          or(
            gt(securityState.score, 0.5),
            gt(securityState.cooldownUntil, at),
            gt(securityState.lockedUntil, at),
          ),
        ),
      tokens: await tx.select().from(canaryTokens).limit(CANARY_MAX),
    }));
    this.heat.load(
      rows.map((r) => ({
        key: r.key,
        score: r.score,
        scoredAt: r.scoredAt.getTime(),
        strikes: r.strikes,
        bans: r.bans,
        cooldownUntil: r.cooldownUntil?.getTime() ?? 0,
        lockedUntil: r.lockedUntil?.getTime() ?? 0,
        updatedAt: r.updatedAt.getTime(),
      })),
    );
    for (const t of tokens) this.canaries.set(t.tokenHash, t.issuedTo);
  }

  async flush(): Promise<void> {
    const rows = this.heat.takeDirty();
    const events = this.events;
    this.events = [];
    if (!rows.length && !events.length) return;
    try {
      await this.db.global(async (tx) => {
        if (rows.length)
          await tx
            .insert(securityState)
            .values(rows.map(toDb))
            .onConflictDoUpdate({
              target: securityState.key,
              set: {
                score: sql`excluded.score`,
                scoredAt: sql`excluded.scored_at`,
                strikes: sql`excluded.strikes`,
                bans: sql`excluded.bans`,
                cooldownUntil: sql`excluded.cooldown_until`,
                lockedUntil: sql`excluded.locked_until`,
                updatedAt: sql`excluded.updated_at`,
              },
            });
        if (events.length)
          await tx
            .insert(securityEvents)
            .values(events.map((e) => ({ ...e, at: new Date(e.at) })));
      });
    } catch (e) {
      this.heat.markDirty(rows);
      this.events = [...events, ...this.events].slice(-EVENT_QUEUE_MAX);
      this.log.error(`security flush failed: ${(e as Error).message}`);
    }
  }

  async sweep(): Promise<void> {
    const now = this.now();
    this.heat.sweep(now);
    await this.db.global(async (tx) => {
      // 24 h untouched means any score has decayed to nothing and any cooldown or lock is over.
      await tx.delete(securityState).where(lt(securityState.updatedAt, new Date(now - DAY_MS)));
      await tx.delete(securityEvents).where(lt(securityEvents.at, new Date(now - EVENT_KEEP_MS)));
    });
  }
}
```

- [ ] **Step 4: Register the service**

In `backend/src/app.module.ts` add the import next to the other platform imports:

```ts
import { SecurityService } from './platform/security/security.service.js';
```

and add `SecurityService,` to `providers` directly after `RateLimits,`.

- [ ] **Step 5: Run the tests and the type check**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-service.test.ts && corepack pnpm run typecheck`
Expected: PASS, typecheck clean. If a test's score expectation is off by rounding, fix the expectation only when the arithmetic in the test comment is wrong; never change a points constant to make a test pass.

- [ ] **Step 6: Format and commit**

```bash
cd ~/Eduverse-security
corepack pnpm exec biome check --write backend/src/platform/security/security.service.ts backend/test/security-service.test.ts backend/src/app.module.ts
git add backend/src/platform/security/security.service.ts backend/test/security-service.test.ts backend/src/app.module.ts
git commit -m "feat(security): SecurityService scores, persists and enforces heat

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The gate and the response observer in `app.ts`

**Files:**
- Modify: `backend/src/app.ts`
- Test: `backend/test/security-gate.test.ts`

**Interfaces:**
- Consumes: `SecurityService.banRemainingS`, `ipEvent`, `observe`, `honeypotHit` (Task 3).
- Produces: no new interface; behaviour: a cookie-less request from a banned public address gets `RATE_LIMITED` with `Retry-After`; `/healthz`, `/readyz` and any request carrying the session cookie are never gated; origin rejections add `origin` heat; every response is observed.

- [ ] **Step 1: Write the failing tests**

Create `backend/test/security-gate.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecurityService } from '../src/platform/security/security.service.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let sec: SecurityService;
beforeAll(async () => {
  h = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'on' });
  sec = h.app.get(SecurityService);
  sec.sleep = async () => undefined;
}, 120_000);
afterAll(() => h?.close());

const get = (url: string, ip: string, extra: Record<string, string> = {}) =>
  h.app.inject({ method: 'GET', url, headers: { 'x-forwarded-for': ip, ...extra } });

describe('the gate', () => {
  it('refuses a banned address with RATE_LIMITED and a Retry-After', async () => {
    sec.honeypotHit('203.0.113.100', '/v1/admin/backup', 'mcp');
    const res = await get('/v1/billing/plans', '203.0.113.100');
    expect(res.statusCode).toBe(429);
    expect(res.json().code).toBe('RATE_LIMITED');
    const wait = Number(res.headers['retry-after']);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(900);
    expect((await get('/v1/billing/plans', '203.0.113.101')).statusCode).toBe(200); // someone else
  });

  it('never gates a request that carries a session cookie; a forged one just gets the usual 401', async () => {
    sec.honeypotHit('203.0.113.102', '/v1/admin/backup', 'mcp');
    const real = await get('/v1/auth/me', '203.0.113.102', { cookie: h.adminA });
    expect(real.statusCode).toBe(200);
    const forged = await get('/v1/auth/me', '203.0.113.102', { cookie: 'edura_session=forged' });
    expect(forged.statusCode).toBe(401);
    expect(forged.json().code).toBe('AUTH_UNAUTHENTICATED');
  });

  it('never gates the health probes', async () => {
    sec.honeypotHit('203.0.113.103', '/v1/admin/backup', 'mcp');
    expect((await get('/healthz', '203.0.113.103')).statusCode).toBe(200);
  });

  it('ignores a private or loopback address (misconfigured proxy), so nobody is gated by it', async () => {
    sec.honeypotHit('10.9.8.7', '/v1/admin/backup', 'mcp');
    expect((await get('/v1/billing/plans', '10.9.8.7')).statusCode).toBe(200);
    expect(sec.score('ip:10.9.8.7')).toBe(0);
  });
});

describe('events', () => {
  it('an origin rejection adds 5', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.110',
      },
      payload: { email: 'a@b.test', password: 'x' },
    });
    expect(res.statusCode).toBe(403);
    expect(sec.score('ip:203.0.113.110')).toBeCloseTo(5, 1);
  });

  it('twenty distinct 404 paths in a minute add 5 once; the same path again adds nothing', async () => {
    for (let i = 0; i < 25; i++) await get(`/v1/nope-${i}`, '203.0.113.111');
    expect(sec.score('ip:203.0.113.111')).toBeCloseTo(5, 1);
    for (let i = 0; i < 30; i++) await get('/v1/nope-same', '203.0.113.112');
    expect(sec.score('ip:203.0.113.112')).toBe(0);
  });

  it('a stale session cookie adds 0.05, a 429 adds 2', async () => {
    await get('/v1/auth/me', '203.0.113.113', { cookie: 'edura_session=expired' });
    expect(sec.score('ip:203.0.113.113')).toBeCloseTo(0.05, 2);
    sec.honeypotHit('203.0.113.114', '/v1/admin/backup', 'mcp');
    // a 429 that the gate itself sent is also observed (the address is capped and already banned)
    await get('/v1/billing/plans', '203.0.113.114');
    expect(sec.tier('ip:203.0.113.114')).toBe('burning');
  });
});

describe('watch mode', () => {
  it('scores but never refuses', async () => {
    const w = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'watch' });
    try {
      const s = w.app.get(SecurityService);
      s.honeypotHit('203.0.113.120', '/v1/admin/backup', 'mcp');
      expect(s.tier('ip:203.0.113.120')).toBe('burning');
      const res = await w.app.inject({
        method: 'GET',
        url: '/v1/billing/plans',
        headers: { 'x-forwarded-for': '203.0.113.120' },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await w.close();
    }
  }, 120_000);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-gate.test.ts`
Expected: FAIL (the first test gets 200, not 429).

- [ ] **Step 3: Add the hooks to `app.ts`**

Add the import near the other platform imports:

```ts
import { SecurityService } from './platform/security/security.service.js';
```

Replace the origin hook and the per-IP hook so that the file reads (the new lines are marked `// security`):

```ts
  const limits = app.get(RateLimits);
  const security = app.get(SecurityService); // security
  // Own-origin only. Browsers always send Origin on cross-site state-changing requests;
  // a present-but-unlisted Origin is rejected before any handler runs (CSRF + login-CSRF).
  fastify.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (
      !SAFE_METHODS.has(req.method) &&
      origin &&
      !originAllowed(origin, env.WEB_ORIGINS, env.SITE_DOMAIN)
    ) {
      security.ipEvent(req.ip, 'origin'); // security
      return reply
        .status(403)
        .header('content-type', 'application/problem+json')
        .send(problem('ORIGIN_NOT_ALLOWED', undefined, req.id));
    }
  });
  // The gate (spec "Layer 1"): a banned address is refused before any work. Requests that carry a
  // session cookie are never gated: whether the cookie is valid is the auth guard's job, so a forged
  // one buys nothing and a real user on a banned school network keeps working. Health probes too.
  fastify.addHook('onRequest', async (req, reply) => { // security
    if (req.url === '/healthz' || req.url === '/readyz') return;
    if (req.cookies?.[env.SESSION_COOKIE_NAME]) return;
    const wait = security.banRemainingS(req.ip);
    if (wait > 0) {
      return reply
        .status(429)
        .header('retry-after', String(wait))
        .header('content-type', 'application/problem+json')
        .send(problem('RATE_LIMITED', undefined, req.id));
    }
  });
```

(keep the existing per-IP ceiling hook exactly as it is, right after). Then, next to the existing slow-request `onResponse` hook, add a second one:

```ts
  // What every response tells us about the caller (429s, stale cookies, scans): scoring only.
  fastify.addHook('onResponse', async (req, reply) => { // security
    if (req.url === '/healthz' || req.url === '/readyz') return;
    security.observe(req.ip, {
      status: reply.statusCode,
      hasSession: Boolean(req.cookies?.[env.SESSION_COOKIE_NAME]),
      path: req.url.split('?')[0] ?? '',
    });
  });
```

Remove the `// security` markers after pasting; they are only here to show what is new.

- [ ] **Step 4: Run the gate tests and the existing rate-limit tests**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-gate.test.ts test/audit-ipv6-limits.test.ts test/origin.test.ts test/audit-signup-oracle.test.ts`
Expected: PASS. (The existing tests send from loopback, which is never scored or gated, and run in the default `watch` mode.)

- [ ] **Step 5: Format and commit**

```bash
cd ~/Eduverse-security
corepack pnpm exec biome check --write backend/src/app.ts backend/test/security-gate.test.ts
git add backend/src/app.ts backend/test/security-gate.test.ts
git commit -m "feat(security): gate banned addresses and score every response

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Honeypots and honeytokens

**Files:**
- Create: `backend/src/platform/security/honeypot.controller.ts`
- Modify: `backend/src/app.module.ts` (add `HoneypotController` to `controllers`), `backend/src/modules/mcp/mcp.controller.ts`, `backend/src/modules/integrations/http/public-api.controller.ts`
- Test: append to `backend/test/security-gate.test.ts`

**Interfaces:**
- Consumes: `SecurityService.honeypotHit`, `decoyDelay`, `checkCanary`, `delayFailure` (Task 3).
- Produces: decoy routes `GET /v1/admin/backup`, `GET /v1/admin/users-export`, `GET /v1/debug/env`, `POST /v1/legacy/login`, `POST /v1/oauth/token`, all `@Public()`, all answering 200 with a decoy token. MCP and public-API bad-token failures now call `delayFailure`; a decoy token at either burns the caller and is answered like any bad token.

- [ ] **Step 1: Confirm no real route collides with the decoys**

Run: `cd ~/Eduverse-security/backend && grep -rnE "Controller\('(admin|debug|legacy|oauth)" src ; grep -rnE "'(admin/backup|admin/users-export|debug/env|legacy/login|oauth/token)'" src`
Expected: no output (nothing real lives there).

- [ ] **Step 2: Add the failing tests**

Append to `backend/test/security-gate.test.ts`:

```ts
import { API_KEY_PREFIX } from '../src/modules/integrations/application/api-keys.js';
import { MCP_TOKEN_PREFIX } from '../src/modules/identity/application/sessions.service.js';

describe('honeypots', () => {
  const decoys: [string, string][] = [
    ['GET', '/v1/admin/backup'],
    ['GET', '/v1/admin/users-export'],
    ['GET', '/v1/debug/env'],
    ['POST', '/v1/legacy/login'],
    ['POST', '/v1/oauth/token'],
  ];

  it.each(decoys)('%s %s answers 200 with a decoy token, bans the caller, writes no real data', async (method, url) => {
    const ip = `203.0.113.${130 + decoys.findIndex((d) => d[1] === url)}`;
    const res = await h.app.inject({
      method: method as 'GET' | 'POST',
      url,
      headers: { 'x-forwarded-for': ip, origin: 'http://localhost:3000' },
      payload: method === 'POST' ? {} : undefined,
    });
    expect(res.statusCode).toBe(200);
    const token = res.json().access_token as string;
    expect(token.startsWith(MCP_TOKEN_PREFIX) || token.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(sec.isCanary(token)).toBe(true);
    expect((await get('/v1/billing/plans', ip)).statusCode).toBe(429);
  });
});

describe('honeytokens', () => {
  it('a decoy MCP key burns whoever uses it and is answered like any bad key', async () => {
    const token = sec.honeypotHit('203.0.113.140', '/v1/admin/backup', 'mcp');
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/mcp',
      headers: { 'x-forwarded-for': '203.0.113.141', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('AUTH_UNAUTHENTICATED');
    expect(sec.banRemainingS('203.0.113.141')).toBeGreaterThan(0);
  });

  it('a decoy API key burns whoever uses it', async () => {
    const token = sec.honeypotHit('203.0.113.142', '/v1/debug/env', 'api_key');
    const res = await get('/v1/public/students', '203.0.113.143', { authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(401);
    expect(sec.banRemainingS('203.0.113.143')).toBeGreaterThan(0);
  });

  it('a bad (not decoy) key fails the same way and burns nobody', async () => {
    const res = await get('/v1/public/students', '203.0.113.144', {
      authorization: `Bearer ${API_KEY_PREFIX}not-a-real-key`,
    });
    expect(res.statusCode).toBe(401);
    expect(sec.banRemainingS('203.0.113.144')).toBe(0);
  });
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-gate.test.ts -t "honey"`
Expected: FAIL (404 for the decoy routes).

- [ ] **Step 4: Write the controller**

Create `backend/src/platform/security/honeypot.controller.ts`:

```ts
import { Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Public } from '../authz/access.js';
import { type CanaryKind, SecurityService } from './security.service.js';

/**
 * Routes nothing real uses. Scanners and curious clients find them by guessing; touching one bans
 * the address (SecurityService.honeypotHit) and answers with a decoy token that burns the client
 * the next time it is used on the real MCP or public-API door. The path names are the spec's.
 */
@Controller()
export class HoneypotController {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}

  private async hit(req: FastifyRequest, kind: CanaryKind) {
    const token = this.security.honeypotHit(req.ip, req.url.split('?')[0] ?? '', kind);
    await this.security.decoyDelay();
    return { access_token: token, token_type: 'Bearer', expires_in: 3600, data: [] };
  }

  @Public()
  @Get('admin/backup')
  backup(@Req() req: FastifyRequest) {
    return this.hit(req, 'api_key');
  }

  @Public()
  @Get('admin/users-export')
  usersExport(@Req() req: FastifyRequest) {
    return this.hit(req, 'api_key');
  }

  @Public()
  @Get('debug/env')
  debug(@Req() req: FastifyRequest) {
    return this.hit(req, 'mcp');
  }

  @Public()
  @Post('legacy/login')
  @HttpCode(200)
  legacyLogin(@Req() req: FastifyRequest) {
    return this.hit(req, 'mcp');
  }

  @Public()
  @Post('oauth/token')
  @HttpCode(200)
  oauthToken(@Req() req: FastifyRequest) {
    return this.hit(req, 'mcp');
  }
}
```

In `backend/src/app.module.ts` add `import { HoneypotController } from './platform/security/honeypot.controller.js';` and put `HoneypotController,` at the end of `controllers`, right before `...MCP_CONTROLLERS,`.

- [ ] **Step 5: Check decoy tokens at the two real doors**

In `backend/src/modules/mcp/mcp.controller.ts`: import `SecurityService` (`import { SecurityService } from '../../platform/security/security.service.js';`), add `@Inject(SecurityService) private readonly security: SecurityService,` to the constructor, and replace the block from `const auth = token.startsWith(...)` through the `if (!auth) return reply...401...send({...});` with:

```ts
    const decoy = Boolean(token) && this.security.checkCanary(req.ip, token);
    const auth =
      !decoy && token.startsWith(MCP_TOKEN_PREFIX)
        ? await this.sessions.resolve(token, { mcp: true })
        : null;
    if (!auth) {
      await this.security.delayFailure(req.ip); // a failed key is held on a hot network, never a good one
      return reply.status(401).header('www-authenticate', 'Bearer realm="edura"').send({
        code: 'AUTH_UNAUTHENTICATED',
        title: 'Connect this AI app again with a new key from Edura (Account, Connected AI apps)',
      });
    }
```

In `backend/src/modules/integrations/http/public-api.controller.ts`: import `SecurityService` the same way, add it to the constructor, and change the two failure points in `run()`:

```ts
    if (!token.startsWith(API_KEY_PREFIX) || token.length > 100)
      throw new AppError('AUTH_UNAUTHENTICATED');
    if (this.security.checkCanary(req.ip, token)) {
      await this.security.delayFailure(req.ip);
      throw new AppError('AUTH_UNAUTHENTICATED');
    }
    const [k] = ( ...unchanged... ).rows;
    if (!k) {
      await this.security.delayFailure(req.ip);
      throw new AppError('AUTH_UNAUTHENTICATED');
    }
```

- [ ] **Step 6: Run the gate tests, then every existing MCP and public-API test**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-gate.test.ts test/mcp.test.ts test/mcp-connections.test.ts test/mcp-portal.test.ts test/mcp-access-matrix.test.ts test/public-api.test.ts test/api-scopes.test.ts && corepack pnpm run typecheck`
Expected: PASS.

- [ ] **Step 7: Format and commit**

```bash
cd ~/Eduverse-security
corepack pnpm exec biome check --write backend/src/platform/security/honeypot.controller.ts backend/src/app.module.ts backend/src/modules/mcp/mcp.controller.ts backend/src/modules/integrations/http/public-api.controller.ts backend/test/security-gate.test.ts
git add backend/src/platform/security/honeypot.controller.ts backend/src/app.module.ts backend/src/modules/mcp/mcp.controller.ts backend/src/modules/integrations/http/public-api.controller.ts backend/test/security-gate.test.ts
git commit -m "feat(security): honeypot routes and decoy tokens on the MCP and public API doors

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Login hardening

**Files:**
- Modify: `backend/src/modules/identity/application/auth.service.ts`, `backend/src/modules/identity/http/auth.controller.ts`, `backend/src/modules/people/application/people.service.ts` (return `userId` from `resetPassword`), `backend/src/modules/people/http/people.controller.ts`
- Test: `backend/test/security-login.test.ts`

**Interfaces:**
- Consumes: `SecurityService.loginFailed`, `loginSucceeded`, `accountBlocked`, `delayFailure`, `clearAccount`.
- Produces: `PeopleService.resetPassword(...)` now resolves `{ tempPassword: string; userId: string }` (the HTTP response still contains only `tempPassword`).

- [ ] **Step 1: Write the failing tests**

Create `backend/test/security-login.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stepAt, totpAt } from '../src/modules/identity/application/totp.js';
import { SecurityService } from '../src/platform/security/security.service.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let sec: SecurityService;
const slept: number[] = [];
beforeAll(async () => {
  h = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'on' });
  sec = h.app.get(SecurityService);
  sec.sleep = async (ms) => {
    slept.push(ms);
  };
}, 120_000);
afterAll(() => h?.close());

const login = (ip: string, payload: Record<string, unknown>) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    },
    payload,
  });
const code = (r: { json: () => { code: string } }) => r.json().code;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function unbase32(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '')) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

describe('cooldown', () => {
  it('four wrong passwords make even the right one answer like a wrong one, until the wait ends', async () => {
    const email = h.A.ownerEmail;
    const ip = '203.0.113.200';
    for (let i = 0; i < 3; i++) expect((await login(ip, { email, password: 'wrong-one-1' })).statusCode).toBe(401);
    expect((await login(ip, { email, password: PASSWORD })).statusCode).toBe(200); // success clears the count

    for (let i = 0; i < 4; i++) await login(ip, { email, password: 'wrong-one-2' });
    const blocked = await login(ip, { email, password: PASSWORD });
    expect(blocked.statusCode).toBe(401);
    expect(code(blocked)).toBe('AUTH_INVALID_CREDENTIALS'); // the same answer as a wrong password

    const before = sec.score(`acct:${h.A.ownerUserId}`);
    await login(ip, { email, password: PASSWORD }); // a right password during the wait adds nothing
    expect(sec.score(`acct:${h.A.ownerUserId}`)).toBeCloseTo(before, 1);

    sec.now = () => Date.now() + 61_000;
    try {
      expect((await login(ip, { email, password: PASSWORD })).statusCode).toBe(200);
    } finally {
      sec.now = () => Date.now();
    }
  }, 120_000);

  it('an administrator reset ends the wait at once and the response keeps its shape', async () => {
    const k = await h.student(h.adminA);
    const ip = '203.0.113.201';
    const who = { school: h.A.slug, username: k.username };
    for (let i = 0; i < 4; i++) await login(ip, { ...who, password: 'wrong-one-3' });
    expect(code(await login(ip, { ...who, password: k.tempPassword }))).toBe('AUTH_INVALID_CREDENTIALS');

    const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
      username: string;
      membershipId: string;
    }[];
    const membershipId = rows.find((r) => r.username === k.username)?.membershipId;
    const reset = await h.ok<Record<string, unknown>>(
      h.call('POST', `/people/${membershipId}/reset-password`, h.adminA),
    );
    expect(Object.keys(reset)).toEqual(['tempPassword']); // no userId leaks to the client
    expect((await login(ip, { ...who, password: reset.tempPassword })).statusCode).toBe(200);
  }, 120_000);
});

describe('events from sign-in', () => {
  it('an unknown account heats only the network, a wrong password the account too', async () => {
    const ip = '203.0.113.202';
    await login(ip, { email: 'nobody-here@example.test', password: 'wrong-one-4' });
    expect(sec.score(`ip:${ip}`)).toBeCloseTo(2, 1);
    await login(ip, { email: h.B.ownerEmail, password: 'wrong-one-4' });
    expect(sec.score(`ip:${ip}`)).toBeCloseTo(2.1, 1);
    expect(sec.score(`acct:${h.B.ownerUserId}`)).toBeCloseTo(5, 1);
  });

  it('a wrong code after the right password heats the account by 8', async () => {
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', cookie));
    await h.ok(h.call('POST', '/auth/mfa/confirm', cookie, { code: totpAt(unbase32(secret), stepAt(Date.now())) }));
    const ip = '203.0.113.203';
    const who = { school: h.A.slug, username: k.username, password: 'a brand new password' };
    expect(code(await login(ip, who))).toBe('AUTH_MFA_CODE_REQUIRED'); // asking for the code is not a failure
    expect(sec.score(`acct:${k.userId}`)).toBe(0);
    expect(code(await login(ip, { ...who, code: '000000' }))).toBe('AUTH_INVALID_CREDENTIALS');
    expect(sec.score(`acct:${k.userId}`)).toBeCloseTo(8, 1);
  }, 120_000);
});

describe('tarpit on sign-in', () => {
  it('holds a failed answer on a hot network and never a good one', async () => {
    const ip = '203.0.113.204';
    for (let i = 0; i < 15; i++) sec.ipEvent(ip, 'unknownAccount'); // 30 points: hot
    slept.length = 0;
    expect((await login(ip, { email: h.A.ownerEmail, password: 'wrong-one-5' })).statusCode).toBe(401);
    expect(slept).toEqual([2000]);
    expect((await login(ip, { email: h.A.ownerEmail, password: PASSWORD })).statusCode).toBe(200);
    expect(slept).toEqual([2000]); // the success was not held
  }, 120_000);

  it('does not hold the "give me your code" step, which is not a failure', async () => {
    const ip = '203.0.113.205';
    for (let i = 0; i < 15; i++) sec.ipEvent(ip, 'unknownAccount');
    slept.length = 0;
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', cookie));
    await h.ok(h.call('POST', '/auth/mfa/confirm', cookie, { code: totpAt(unbase32(secret), stepAt(Date.now())) }));
    const r = await login(ip, { school: h.A.slug, username: k.username, password: 'a brand new password' });
    expect(code(r)).toBe('AUTH_MFA_CODE_REQUIRED');
    expect(slept).toEqual([]);
  }, 120_000);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-login.test.ts`
Expected: FAIL (no cooldown, `userId` shape, no scores).

- [ ] **Step 3: Wire `AuthService.login`**

In `backend/src/modules/identity/application/auth.service.ts`: import `SecurityService` (`import { SecurityService } from '../../../platform/security/security.service.js';`) and add `@Inject(SecurityService) private readonly security: SecurityService,` to the constructor. Then replace the start of `login` (from `const { row, institutionId } = ...` through the first `throw`) with:

```ts
    const { row, institutionId } = await this.findAccount(input);
    // Always verify something, so timing does not reveal whether the account exists.
    const ok = await verifyPassword(row?.hash ?? (await dummyHash()), input.password);
    if (!ok) {
      // A wrong guess heats the network, and the account too when there is a password to guess.
      this.security.loginFailed(meta.ip ?? '', row?.hash ? row.user.id : null, row?.hash ? 'password' : 'unknown');
    }
    if (!row?.hash || !ok || row.user.status !== 'active') {
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    // A cooldown (or lock) is silent: even the right password gets the wrong-password answer, and
    // adds nothing, so a correct guess cannot be told apart and the wait cannot be stretched by it.
    // Verified first on purpose, so the timing stays the same.
    if (this.security.accountBlocked(row.user.id)) throw new AppError('AUTH_INVALID_CREDENTIALS');
```

and in the MFA block, replace the failing branch:

```ts
      if (!(await this.mfa.verifyLogin(row.user.id, input))) {
        this.security.loginFailed(meta.ip ?? '', row.user.id, 'mfa');
        throw new AppError('AUTH_INVALID_CREDENTIALS');
      }
```

and right after `const session = await this.sessions.create({...});` add:

```ts
    this.security.loginSucceeded(row.user.id);
```

- [ ] **Step 4: Hold failed sign-ins on a hot network**

In `backend/src/modules/identity/http/auth.controller.ts`: import `SecurityService` (`import { SecurityService } from '../../../platform/security/security.service.js';`), add `@Inject(SecurityService) private readonly security: SecurityService,` to the constructor, and replace the `const r = await this.auth.login(...)` line in `login()` with:

```ts
    const r = await this.auth
      .login(body, { ip: req.ip, userAgent: req.headers['user-agent'] })
      .catch(async (e: unknown) => {
        // Only a wrong answer is held (and only on a hot network). Asking for the one-time code,
        // or any other step, is not a failure.
        if (e instanceof AppError && e.code === 'AUTH_INVALID_CREDENTIALS')
          await this.security.delayFailure(req.ip);
        throw e;
      });
```

- [ ] **Step 5: Clear the wait on an administrator reset**

In `backend/src/modules/people/application/people.service.ts`, at the end of `resetPassword` change `return { tempPassword };` to `return { tempPassword, userId };`.

In `backend/src/modules/people/http/people.controller.ts`: import `SecurityService`, change the constructor to

```ts
  constructor(
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}
```

and replace the `reset` handler with:

```ts
  @RequirePermission('people:manage')
  @Post(':membershipId/reset-password')
  @HttpCode(200)
  async reset(@Auth() a: AuthContext, @Param('membershipId') id: string) {
    const { tempPassword, userId } = await this.people.resetPassword(
      this.actor(a),
      a.permissions,
      z.string().uuid().parse(id),
    );
    this.security.clearAccount(userId); // a new temporary password ends any wait at once
    return { tempPassword }; // the person's id is not the client's business
  }
```

- [ ] **Step 6: Run the new tests and every existing sign-in related test**

Run: `cd ~/Eduverse-security/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/security-login.test.ts test/sessions.test.ts test/audit-session-expiry.test.ts test/audit-people.test.ts test/people-tools.test.ts test/audit-signup-oracle.test.ts && corepack pnpm run typecheck`
Expected: PASS. If a test elsewhere constructs `PeopleController` or `AuthController` by hand, it fails to compile: fix the construction, do not weaken the new injection.

- [ ] **Step 7: Format and commit**

```bash
cd ~/Eduverse-security
corepack pnpm exec biome check --write backend/src/modules/identity/application/auth.service.ts backend/src/modules/identity/http/auth.controller.ts backend/src/modules/people/application/people.service.ts backend/src/modules/people/http/people.controller.ts backend/test/security-login.test.ts
git add backend/src/modules/identity backend/src/modules/people backend/test/security-login.test.ts
git commit -m "feat(security): escalating account cooldown and held failures at sign-in

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: User guide, assistant knowledge and the full check

**Files:**
- Modify: `docs/user-guide/build.py` (the `F("Sign in", ...)` entry, its `tip`)
- Regenerate: `docs/user-guide/Edura-User-Guide.pdf`, `docs/user-guide/edura-user-guide.html`, `backend/src/modules/assistant/content/manual.ts`, `frontend/web/app/(app)/features.ts` (never hand-edit the last two)

- [ ] **Step 1: Edit the sign-in tip**

In `docs/user-guide/build.py`, in the `F("Sign in", ...)` entry replace the last argument (the tip string `"Too many wrong tries in a short time are blocked for a while to stop password guessing. Wait a few minutes and try again."`) with:

```python
      "After several wrong passwords in a row, Edura makes the account wait before it accepts another try: 1 minute, then 5, 15 and 60 minutes, and at most 4 hours. While it waits, even the right password is refused with the same message as a wrong one, so nobody can learn whether a guess was right. The wait ends by itself, and an administrator who gives you a new temporary password ends it at once. If many wrong tries come from the same place, wrong answers also arrive more slowly; a right password is never slowed."),
```

- [ ] **Step 2: Check the generated files are not someone else's work in progress**

Run: `cd ~/Eduverse-security && git status --short docs/user-guide backend/src/modules/assistant/content/manual.ts "frontend/web/app/(app)/features.ts"`
Expected: only `docs/user-guide/build.py` is modified. If any generated file shows uncommitted changes you did not make, stop and ask the owner before regenerating (repo `CLAUDE.md`).

- [ ] **Step 3: Rebuild the guide and the assistant files**

```bash
cd ~/Eduverse-security
python3 docs/user-guide/build.py
python3 docs/user-guide/export-assistant.py
corepack pnpm exec biome format --write backend/src/modules/assistant/content/manual.ts "frontend/web/app/(app)/features.ts"
git status --short
```

Expected: `build.py` prints the feature count and the located-in-PDF count (no drop from before); the changed files are `build.py`, the PDF, the HTML, `manual.ts`, `features.ts`. Open the sign-in page of the PDF (`pdftotext` the PDF and grep `wait before it accepts`) to confirm the new tip is there.

- [ ] **Step 4: Run the whole backend suite, the type check and biome on changed files**

```bash
cd ~/Eduverse-security/backend
corepack pnpm run typecheck
TMPDIR=/var/tmp corepack pnpm exec vitest run
cd .. && corepack pnpm exec biome check $(git diff --name-only origin/main -- '*.ts' '*.tsx' '*.json' | grep -v '^database/migrations/meta' | tr '\n' ' ')
```

Expected: typecheck clean; every test file PASS (the full run takes several minutes); biome clean. Any failure in a file this plan did not touch is reported, not fixed or skipped.

- [ ] **Step 5: Commit**

```bash
cd ~/Eduverse-security
git add docs/user-guide backend/src/modules/assistant/content/manual.ts "frontend/web/app/(app)/features.ts"
git commit -m "docs(guide): sign-in waits after repeated wrong passwords

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Hand-over notes (write them into the final message, not into a file)**

State: production stays on `SECURITY_MODE=watch` (default) until PR 2 ships trusted devices; the migration takes the next free number and collides with PR #137's 0059 to 0068 (whichever merges second renumbers); no client changes, so no Flutter work in this PR; the existing `portal-main.ts` login has its own limiter and is not part of this change; the Vector shipper already forwards `security.alert` warn lines to Axiom (it drops only Nest startup chatter and repeats over 5 a minute).

---

## Self-review (run by the plan's author)

- **Spec coverage (PR 1 scope).** Shared core: HeatService keys, decay, tiers, caps, points, persistence, flush, sweep, events plus alert line, env (`SECURITY_MODE`, `TARPIT_MAX_HELD`), private-address guard: Tasks 1 to 3. Data model `security_state`, `security_events`, `canary_tokens`: Task 2. Layer 1: gate (item 1) Task 4; tarpit that delays failures only (item 2) Tasks 3 and 6 (login) and 5 (MCP, public API); events that add heat (item 3) Tasks 3, 4 and 6; honeypots (item 4) and honeytokens (item 5) Task 5; login hardening, cooldown, silent while blocked, success and admin-reset clear (item 6) Tasks 3 and 6 (trusted-device bypass is PR 2, as the spec says). Guide chapter: Task 7. Not in this plan on purpose: `MFA_STAFF_ENFORCED_FROM` (PR 2), `dev:` and `user:` keys (PR 2 and 3).
- **Placeholders.** None: every step has code or an exact command.
- **Type consistency.** `SecurityService` method names and signatures match between Task 3 (definition), Tasks 4 to 6 (use) and the tests. `HeatMap.lock/fail/clearStrikes/lockedUntil/coolingUntil/burn/add` match between Task 1 and Task 3. `resetPassword` now returns `{ tempPassword, userId }`, used only by `PeopleController.reset`.
- **Review Focus coverage.** 1: Task 4 tests 2 and 3. 2: Task 3 school test and Task 6 tarpit test. 3: Task 3 persistence test. 4: Task 3 private-address test and Task 4 test 4. 5: Task 1 bounds tests.
