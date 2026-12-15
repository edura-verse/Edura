import { createHash, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { sessions } from '../../modules/identity/infrastructure/schema.js';
import { TtlCache } from '../cache/ttl-cache.js';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { ALL_CAMPUSES, Db } from '../db/db.js';
import { ipKey } from '../http/rate-limit.js';
import {
  BAN_BASE_MS,
  DistinctBurst,
  HeatMap,
  type HeatRow,
  IP_CAP,
  LOCK_BASE_MS,
  type Tier,
  tarpitDelayMs,
  WindowCounter,
} from './heat.js';
import { isPublicIp } from './public-ip.js';
import { canaryTokens, securityEvents, securityState, trustedDevices } from './schema.js';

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

/** Layer 3: what a signed-in person does (spec table "User heat"). */
export type UserEvent = 'denied' | 'scan' | 'rateLimited' | 'export' | 'risky' | 'night';
const USER_POINTS: Record<UserEvent, number> = {
  denied: 1,
  scan: 5,
  rateLimited: 3,
  export: 10,
  risky: 5,
  night: 2,
};
/** Exports in 10 minutes that cost nothing. */
const EXPORTS_FREE = 2;
/** Owner writes before this local hour count as night writes, at most NIGHT_MAX an hour. */
const NIGHT_END_HOUR = 5;
const NIGHT_MAX = 10;
const DEFAULT_ZONE = 'Asia/Karachi';

/** A signed-in caller as the response observer sees it. `watch` comes from @StepUp('risky' | 'export'). */
export interface Caller {
  userId: string;
  institutionId?: string;
  owner: boolean;
  watch?: 'risky' | 'export';
}

const FLUSH_MS = 5_000;
const SWEEP_MS = 3_600_000;
const DAY_MS = 86_400_000;
const EVENT_KEEP_MS = 90 * DAY_MS;
const DEVICE_KEEP_MS = 400 * DAY_MS;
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
  protected readonly heat = new HeatMap();
  private readonly failures = new WindowCounter(15 * 60_000);
  private readonly probes = new DistinctBurst();
  private readonly userScans = new DistinctBurst();
  private readonly exportsDone = new WindowCounter(10 * 60_000);
  private readonly nightWrites = new WindowCounter(3_600_000);
  /** institution id -> its time zone (institution_settings.timezone). */
  private readonly zones = new TtlCache<string>(3_600_000);
  /** Background work started by an event (night check, sign-out everywhere); see settled(). */
  private readonly pending = new Set<Promise<unknown>>();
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
    @Inject(Db) protected readonly db: Db,
    @Inject(ENV) protected readonly env: Env,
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

  protected alert(
    kind: string,
    key: string,
    tier: Tier | null,
    meta: Record<string, unknown> = {},
    userId: string | null = null,
  ): void {
    if (this.mode === 'off') return;
    const extra = Object.keys(meta).length ? ` meta=${JSON.stringify(meta)}` : '';
    this.log.warn(
      `security.alert kind=${kind} key=${key} tier=${tier ?? '-'} mode=${this.mode}${extra}`,
    );
    if (this.events.length >= EVENT_QUEUE_MAX) this.events.shift();
    this.events.push({ at: this.now(), kind, key, tier, userId, meta });
  }

  protected bump(key: string, points: number, cap?: number, userId?: string): void {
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

  /**
   * `unknown` = no such account (or none with a password): only the network is heated.
   * `deviceHash`: the failure came from a trusted device of this person, which heats that device too,
   * so a stolen device cookie cannot be used to guess past the cooldown.
   */
  loginFailed(
    ip: string,
    userId: string | null,
    why: 'password' | 'unknown' | 'mfa',
    deviceHash?: string,
  ): void {
    if (this.mode === 'off') return;
    this.ipEvent(
      ip,
      why === 'unknown' ? 'unknownAccount' : why === 'mfa' ? 'mfaWrong' : 'wrongPassword',
    );
    if (!userId) return;
    const key = `acct:${userId}`;
    const now = this.now();
    const points = why === 'mfa' ? ACCT_POINTS.mfa : ACCT_POINTS.password;
    this.bump(key, points, undefined, userId);
    if (deviceHash) this.bump(`dev:${deviceHash}`, points, undefined, userId);
    const f = this.heat.fail(key, now);
    if (f.cooldownUntil > now)
      this.alert(
        'cooldown',
        key,
        this.heat.tier(key, now),
        { strikes: f.strikes, minutes: Math.round((f.cooldownUntil - now) / 60_000) },
        userId,
      );
  }

  loginSucceeded(userId: string): void {
    if (this.mode !== 'off') this.heat.clearStrikes(`acct:${userId}`, this.now());
  }

  /** An administrator gave the person a new temporary password: the wait is over, the heat gone. */
  clearAccount(userId: string): void {
    if (this.mode === 'off') return;
    this.loginSucceeded(userId);
    this.heat.cool(`acct:${userId}`, this.now());
  }

  /** A wrong password or code when confirming a risky action: heats the account, no strike. */
  stepUpFailed(ip: string, userId: string): void {
    if (this.mode === 'off') return;
    this.ipEvent(ip, 'wrongPassword');
    this.bump(`acct:${userId}`, ACCT_POINTS.password, undefined, userId);
  }

  /** A person signed in from a device they never used before (and they have others). */
  newDevice(userId: string, meta: Record<string, unknown> = {}): void {
    this.alert('new_device', `acct:${userId}`, null, meta, userId);
  }

  /** Locks the account: 60 minutes, doubling on repeat to 24 h. No trusted device bypasses it. */
  lockAccount(userId: string, why = 'lock'): number {
    if (this.mode === 'off') return 0;
    const key = `acct:${userId}`;
    const until = this.heat.lock(key, LOCK_BASE_MS, this.now());
    this.alert(
      why,
      key,
      this.heat.tier(key, this.now()),
      {
        lockedUntil: new Date(until).toISOString(),
      },
      userId,
    );
    return until;
  }

  observe(
    ip: string,
    r: {
      status: number;
      hasSession: boolean;
      path: string;
      /** The problem code of an error answer. */
      code?: string;
      write?: boolean;
      caller?: Caller;
    },
  ): void {
    if (this.mode === 'off') return;
    if (r.caller) this.observeCaller(r.caller, r);
    if (r.status === 429) {
      this.ipEvent(ip, 'rateLimited');
    } else if (r.status === 401 && r.hasSession && !r.path.startsWith('/v1/auth/login')) {
      // Sign-in has its own events; and a cookie the browser still sends after it expired is normal.
      this.ipEvent(ip, 'badSession');
    } else if ((r.status === 403 || r.status === 404) && isPublicIp(ip)) {
      if (this.probes.hit(ipKey(ip), r.path, this.now())) this.ipEvent(ip, 'probe');
    }
  }

  // ---------------------------------------------------------------- enforcement (only in `on`)

  /** A lock always blocks; a cooldown blocks unless the sign-in comes from a trusted device. */
  accountBlocked(userId: string, trustedDevice = false): boolean {
    if (!this.enforcing) return false;
    const key = `acct:${userId}`;
    const now = this.now();
    if (this.heat.lockedUntil(key, now) > 0) return true;
    return !trustedDevice && this.heat.coolingUntil(key, now) > 0;
  }

  /** Hot or burning: someone is working on this account, so unknown devices are kept out. */
  accountHot(userId: string): boolean {
    if (!this.enforcing) return false;
    const t = this.tier(`acct:${userId}`);
    return t === 'hot' || t === 'burning';
  }

  /** A trusted device that has itself been failing too often loses its bypass. */
  deviceUsable(deviceHash: string): boolean {
    if (!this.enforcing) return true;
    const t = this.tier(`dev:${deviceHash}`);
    return t !== 'hot' && t !== 'burning';
  }

  /** Seconds a banned address must wait; 0 = not banned (or not enforcing). */
  banRemainingS(ip: string): number {
    if (!this.enforcing || !isPublicIp(ip)) return 0;
    const now = this.now();
    const until = this.heat.lockedUntil(`ip:${ipKey(ip)}`, now);
    return until ? Math.max(1, Math.ceil((until - now) / 1000)) : 0;
  }

  protected async hold(ms: number): Promise<void> {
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
    await this.load().catch((e: Error) =>
      this.log.error(`security state not loaded: ${e.message}`),
    );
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
          await tx.insert(securityEvents).values(events.map((e) => ({ ...e, at: new Date(e.at) })));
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
      // A device cookie lives 400 days: a device unused that long is forgotten.
      await tx
        .delete(trustedDevices)
        .where(lt(trustedDevices.lastSeen, new Date(now - DEVICE_KEEP_MS)));
    });
  }

  // ---------------------------------------------------------------- Layer 3: the signed-in person

  private track(p: Promise<unknown>): void {
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  /** Waits for background work started by events (tests). */
  async settled(): Promise<void> {
    await Promise.all([...this.pending]);
  }

  /** Burning: every session revoked and the account locked (60 min, doubling), only in `on`. */
  userEvent(userId: string, kind: UserEvent): void {
    if (this.mode === 'off') return;
    const key = `user:${userId}`;
    // Ordinary admin work (password resets at term start, setting up payment details, late
    // nights) can make a person hot but never burning: only refusals, scans and exports can lock.
    const cap = kind === 'risky' || kind === 'night' ? IP_CAP : undefined;
    const r = this.heat.add(key, USER_POINTS[kind], this.now(), cap);
    if (r.after === r.before) return;
    this.alert('tier', key, r.after, { event: kind }, userId);
    if (r.after === 'burning' && this.enforcing) this.track(this.burnUser(userId));
  }

  private async burnUser(userId: string): Promise<void> {
    this.lockAccount(userId, 'user_burning');
    await this.db
      .global((tx) =>
        tx
          .update(sessions)
          .set({ revokedAt: new Date(), revokedReason: 'security_lock' })
          .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt))),
      )
      .catch((e: Error) => this.log.error(`sessions not revoked for ${userId}: ${e.message}`));
  }

  /** Hot or burning: a @StepUp() route then wants the password from the last minute. */
  userHot(userId: string): boolean {
    if (!this.enforcing) return false;
    const t = this.tier(`user:${userId}`);
    return t === 'hot' || t === 'burning';
  }

  /** An Owner or Edura staff decided this person is fine. Locks stay. */
  clearUser(userId: string): void {
    this.heat.cool(`user:${userId}`, this.now());
  }

  private observeCaller(
    c: Caller,
    r: { status: number; path: string; code?: string; write?: boolean },
  ) {
    const now = this.now();
    if (r.status === 403 && r.code === 'AUTHZ_PERMISSION_DENIED')
      this.userEvent(c.userId, 'denied');
    else if (r.status === 404) {
      if (this.userScans.hit(c.userId, r.path, now)) this.userEvent(c.userId, 'scan');
    } else if (r.status >= 200 && r.status < 300) {
      if (c.watch === 'export' && this.exportsDone.hit(c.userId, now) > EXPORTS_FREE)
        this.userEvent(c.userId, 'export');
      if (c.watch === 'risky') this.userEvent(c.userId, 'risky');
      if (r.write && c.owner && c.institutionId)
        this.track(this.nightWrite(c.userId, c.institutionId, now));
    }
  }

  private async nightWrite(userId: string, institutionId: string, now: number): Promise<void> {
    const zone = await this.zones
      .getOrLoad(institutionId, () =>
        this.db.withTenant({ tenantId: institutionId, campus: ALL_CAMPUSES }, async (tx) => {
          const [row] = (await tx.execute(sql`select timezone from institution_settings limit 1`))
            .rows as { timezone?: string }[];
          return row?.timezone || DEFAULT_ZONE;
        }),
      )
      .catch(() => DEFAULT_ZONE);
    const hourIn = (timeZone: string) =>
      Number(
        new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(
          now,
        ),
      );
    let hour: number;
    try {
      hour = hourIn(zone);
    } catch {
      hour = hourIn(DEFAULT_ZONE); // a time zone name the runtime does not know
    }
    if (hour < NIGHT_END_HOUR && this.nightWrites.hit(userId, now) <= NIGHT_MAX)
      this.userEvent(userId, 'night');
  }
}
