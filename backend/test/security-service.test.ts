import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MCP_TOKEN_PREFIX } from '../src/modules/identity/application/sessions.service.js';
import { API_KEY_PREFIX } from '../src/modules/integrations/application/api-keys.js';
import { canaryTokens, securityEvents, securityState } from '../src/platform/security/schema.js';
import { CANARY_PREFIX, SecurityService } from '../src/platform/security/security.service.js';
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
  warn.mock.calls.filter((c: unknown[]) => String(c[0]).includes(`security.alert kind=${kind} `));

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
  it('holds failures on a hot ip, doubling', async () => {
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
    await db.global((tx) =>
      tx.delete(securityEvents).where(eq(securityEvents.key, 'ip:203.0.113.81')),
    );
    await db.global((tx) =>
      tx.delete(securityState).where(eq(securityState.key, 'ip:203.0.113.81')),
    );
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
    await db.global((tx) =>
      tx.delete(securityEvents).where(eq(securityEvents.key, 'ip:sweep-new')),
    );
  });
});
