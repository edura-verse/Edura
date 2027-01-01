import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { AuthContext, ResolveOpts, SessionResolver } from '../../../platform/authz/access.js';
import { type Codec, SharedCache } from '../../../platform/cache/shared-cache.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV, WHATSAPP_CODES } from '../../../platform/config/tokens.js';
import { Db } from '../../../platform/db/db.js';
import { contactEmailGateOn } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import type { WhatsAppCodePort } from '../../../platform/whatsapp/codes.js';
import { TenancyService } from '../../tenancy/application/tenancy.service.js';
import { institutions, memberships } from '../../tenancy/infrastructure/schema.js';
import { credentials, sessions, users } from '../infrastructure/schema.js';
import { canUseOrgLevel, pickLevel } from './campus-level.js';

// ponytail: fixed lifetimes; make per-institution (within platform bounds) when settings land.
const IDLE_MS = 8 * 60 * 60 * 1000;
const ABSOLUTE_MS = 24 * 60 * 60 * 1000;
const TOUCH_AFTER_MS = 60 * 1000;
// AI app connections (Edura MCP, spec 2026-11-30 §5.1): long-lived, read-only, at most 5 a person.
const MCP_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const MCP_ABSOLUTE_MS = 90 * 24 * 60 * 60 * 1000;
export const MCP_MAX_PER_USER = 5;
export const MCP_TOKEN_PREFIX = 'edura_mcp_';

/**
 * What a membership may do: campuses, level and permissions. Recomputing it costs ~8 database
 * round trips, so it is kept for ACCESS_TTL_MS. Everything that decides WHETHER someone is let in
 * is still read on EVERY request: the session row (revoked, expired, user disabled, temporary
 * password) and the membership and institution status. So sign-out, password changes, removal and
 * suspension take effect at once. Role grants/removals clear the institution's entries
 * (MembersService); a role changed any other way applies within ACCESS_TTL_MS.
 */
const ACCESS_TTL_MS = 15_000;
type TenantAccess = Pick<
  AuthContext,
  'permissions' | 'mfaRequired' | 'roles' | 'campusId' | 'orgLevel'
> & { canOrgLevel: boolean; campuses: AuthContext['campuses'] };

/** The permission set travels as a list (JSON has no Set). */
const accessCodec: Codec<TenantAccess> = {
  encode: (a) => ({ ...a, permissions: [...a.permissions] }),
  decode: (raw) => {
    const a = raw as Omit<TenantAccess, 'permissions'> & { permissions: string[] };
    return { ...a, permissions: new Set(a.permissions) };
  },
};

/** Cache scope of everything that depends on who holds which role in an institution. */
export const institutionScope = (institutionId: string): string => `i:${institutionId}`;

@Injectable()
export class AccessCache {
  constructor(@Inject(SharedCache) private readonly cache: SharedCache) {}

  /** One member's access in one institution, at the campus level they chose. */
  getOrLoad(
    institutionId: string,
    membershipId: string,
    userId: string,
    campusId: string | null,
    load: () => Promise<TenantAccess>,
  ): Promise<TenantAccess> {
    return this.cache.getOrLoad(
      institutionScope(institutionId),
      `access:${membershipId}:${userId}:${campusId ?? ''}`,
      load,
      { ttlMs: ACCESS_TTL_MS, codec: accessCodec },
    );
  }

  /**
   * Call after any change to who holds which role in an institution. With Redis this reaches every
   * API process; await it so the next request cannot read the old access.
   */
  forgetInstitution(institutionId: string): Promise<void> {
    return this.cache.forget(institutionScope(institutionId));
  }
}

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export interface NewSession {
  userId: string;
  institutionId?: string;
  membershipId?: string;
  mfaVerifiedAt?: Date;
  /** Chosen campus; null/absent = the member's default level (pickLevel). */
  activeCampusId?: string | null;
  ip?: string;
  userAgent?: string;
  /** Token rotation (institution or campus switch): never outlive the session being replaced. */
  absoluteExpiresAt?: Date;
}

@Injectable()
export class SessionService implements SessionResolver {
  /** Whether people confirm their email and number at first sign-in (spec 2026-12-15 §2.3). */
  private readonly emailGate: boolean;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(AccessCache) private readonly accessCache: AccessCache,
    @Inject(ENV) env: Env,
    @Inject(WHATSAPP_CODES) private readonly whatsapp: WhatsAppCodePort | null,
  ) {
    this.emailGate = contactEmailGateOn(env);
  }

  /** Returns the raw token once; only its SHA-256 is stored. */
  async create(input: NewSession): Promise<{ token: string; sessionId: string }> {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const [row] = await this.db.global((tx) =>
      tx
        .insert(sessions)
        .values({
          tokenHash: hashToken(token),
          userId: input.userId,
          activeInstitutionId: input.institutionId,
          membershipId: input.membershipId,
          activeCampusId: input.activeCampusId ?? null,
          mfaVerifiedAt: input.mfaVerifiedAt,
          ip: input.ip,
          userAgent: input.userAgent?.slice(0, 300),
          idleExpiresAt: new Date(now + IDLE_MS),
          absoluteExpiresAt: new Date(
            Math.min(now + ABSOLUTE_MS, input.absoluteExpiresAt?.getTime() ?? Infinity),
          ),
        })
        .returning({ id: sessions.id }),
    );
    if (!row) throw new Error('session insert failed');
    return { token, sessionId: row.id };
  }

  /**
   * Runs on every request, so it is ONE transaction: session check, membership check and the
   * idle-timer touch share a BEGIN/COMMIT (the database is a long round trip away). Nothing here
   * is cached: sign-out, disabling a user and removing a membership still apply at once.
   */
  async resolve(token: string, opts: ResolveOpts = {}): Promise<AuthContext | null> {
    const now = new Date();
    const found = await this.db.global(async (tx) => {
      const [s] = await tx
        .select({
          session: sessions,
          userStatus: users.status,
          mustChange: credentials.mustChangePassword,
          emailVerified: sql<boolean>`${users.contactEmailVerifiedAt} is not null`,
          phoneVerified: sql<boolean>`${users.contactPhoneVerifiedAt} is not null`,
          emailDueAt: users.contactEmailDueAt,
          // Same effect as Db.withUser, without its extra round trip: the user context (which
          // memberships RLS reads) is set from the session row the token matched.
          userCtx: sql`set_config('app.user_id', ${sessions.userId}::text, true)`,
        })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .leftJoin(credentials, eq(credentials.userId, sessions.userId))
        .where(eq(sessions.tokenHash, hashToken(token)));
      if (!s) return null;
      const { session } = s;
      if (
        session.revokedAt ||
        s.userStatus !== 'active' ||
        session.idleExpiresAt <= now ||
        session.absoluteExpiresAt <= now
      ) {
        return null;
      }
      // A key is accepted only by the MCP endpoint, a browser session only everywhere else.
      if ((session.kind === 'mcp') !== Boolean(opts.mcp)) return null;
      let institutionId = session.activeInstitutionId;
      let membershipId = session.membershipId;
      if (opts.mcp && opts.school) {
        // An organization owner asks about another institute of theirs (spec §5.3). Same rule as
        // /auth/switch: an active (or alumni) membership in an active institute (checked below).
        const [m] = await tx
          .select({ id: memberships.id, institutionId: institutions.id })
          .from(memberships)
          .innerJoin(institutions, eq(institutions.id, memberships.institutionId))
          .where(and(eq(memberships.userId, session.userId), eq(institutions.slug, opts.school)));
        if (!m) return null;
        institutionId = m.institutionId;
        membershipId = m.id;
      }
      let live: { slug: string; status: string } | undefined;
      if (institutionId && membershipId) {
        // Re-verify on every request (never cached): membership and institution still active.
        [live] = await tx
          .select({ slug: institutions.slug, status: memberships.status })
          .from(memberships)
          .innerJoin(institutions, eq(institutions.id, memberships.institutionId))
          .where(
            and(
              eq(memberships.id, membershipId),
              eq(memberships.userId, session.userId),
              eq(memberships.institutionId, institutionId),
              inArray(memberships.status, ['active', 'alumni']),
              eq(institutions.status, 'active'),
            ),
          );
        if (!live) return null;
      }
      if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
        const idle = session.kind === 'mcp' ? MCP_IDLE_MS : IDLE_MS;
        await tx
          .update(sessions)
          .set({
            lastSeenAt: now,
            idleExpiresAt: new Date(
              Math.min(now.getTime() + idle, session.absoluteExpiresAt.getTime()),
            ),
          })
          .where(eq(sessions.id, session.id));
      }
      return {
        session,
        mustChange: s.mustChange,
        emailVerified: s.emailVerified,
        phoneVerified: s.phoneVerified,
        emailDueAt: s.emailDueAt,
        live,
        institutionId,
        membershipId,
      };
    });
    if (!found) return null;
    const { session, live, institutionId, membershipId } = found;
    // A key always works at the member's default level (organization level when allowed).
    const campusChoice = session.kind === 'mcp' ? null : session.activeCampusId;

    let ctx: AuthContext = {
      sessionId: session.id,
      userId: session.userId,
      absoluteExpiresAt: session.absoluteExpiresAt,
      permissions: new Set(),
      mfaVerified: Boolean(session.mfaVerifiedAt),
      mfaRequired: false,
      roles: [],
      mustChangePassword: found.mustChange ?? false,
      mustVerifyEmail: false,
      campusId: null,
      orgLevel: false,
      canOrgLevel: false,
      campuses: [],
      ...(session.kind === 'mcp' ? { viaMcp: true } : {}),
    };
    if (institutionId && membershipId && live) {
      const access = await this.accessCache.getOrLoad(
        institutionId,
        membershipId,
        session.userId,
        campusChoice,
        () => this.tenantAccess(session.userId, institutionId, membershipId, campusChoice),
      );
      ctx = { ...ctx, ...access, institutionId, institutionSlug: live.slug, membershipId };
      if (live.status === 'alumni') ctx.readOnly = true;
      // Everyone but the Super Admin confirms an email, and a number too where codes can be sent
      // to one. Decided after the roles are known, so an Owner is never held. (The names say
      // "email" because the web and mobile apps already read them.)
      const confirmed = found.emailVerified && (found.phoneVerified || !this.whatsapp);
      if (this.emailGate && !confirmed && !ctx.roles.includes('owner')) {
        ctx.mustVerifyEmail = !(found.emailDueAt && found.emailDueAt > now);
        ctx.emailDueAt = found.emailDueAt;
      }
    }
    return ctx;
  }

  /** Campuses, level and permissions of a membership already checked to be active. */
  private async tenantAccess(
    userId: string,
    institutionId: string,
    membershipId: string,
    activeCampusId: string | null,
  ): Promise<TenantAccess> {
    const campusAccess = await this.tenancy.campusAccess(institutionId, userId, membershipId);
    const level = pickLevel(activeCampusId, campusAccess);
    const access = await this.tenancy.accessFor(
      institutionId,
      userId,
      membershipId,
      level.campusId,
    );
    return {
      permissions: access.permissions,
      mfaRequired: access.mfaRequired,
      roles: access.roles,
      campusId: level.campusId,
      orgLevel: level.orgLevel,
      canOrgLevel: canUseOrgLevel(campusAccess),
      campuses: campusAccess.campuses,
    };
  }

  /** An AI app connection: a long-lived, read-only session whose key is shown to the person once. */
  async createConnection(
    input: NewSession & { label: string },
  ): Promise<{ token: string; id: string }> {
    const token = MCP_TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const now = Date.now();
    return this.db.global(async (tx) => {
      const [c] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, input.userId),
            eq(sessions.kind, 'mcp'),
            isNull(sessions.revokedAt),
            sql`${sessions.absoluteExpiresAt} > now()`,
            sql`${sessions.idleExpiresAt} > now()`,
          ),
        );
      if ((c?.n ?? 0) >= MCP_MAX_PER_USER) throw new AppError('MCP_CONNECTION_LIMIT');
      const [row] = await tx
        .insert(sessions)
        .values({
          tokenHash: hashToken(token),
          userId: input.userId,
          activeInstitutionId: input.institutionId,
          membershipId: input.membershipId,
          mfaVerifiedAt: input.mfaVerifiedAt,
          ip: input.ip,
          userAgent: input.userAgent?.slice(0, 300),
          kind: 'mcp',
          label: input.label,
          idleExpiresAt: new Date(now + MCP_IDLE_MS),
          absoluteExpiresAt: new Date(now + MCP_ABSOLUTE_MS),
        })
        .returning({ id: sessions.id });
      if (!row) throw new Error('connection insert failed');
      return { token, id: row.id };
    });
  }

  /** A person's live AI app connections (never the key: only its hash is stored). */
  listConnections(userId: string) {
    return this.db.global((tx) =>
      tx
        .select({
          id: sessions.id,
          label: sessions.label,
          createdAt: sessions.createdAt,
          lastSeenAt: sessions.lastSeenAt,
          absoluteExpiresAt: sessions.absoluteExpiresAt,
        })
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, userId),
            eq(sessions.kind, 'mcp'),
            isNull(sessions.revokedAt),
            sql`${sessions.absoluteExpiresAt} > now()`,
            sql`${sessions.idleExpiresAt} > now()`,
          ),
        )
        .orderBy(sessions.createdAt),
    );
  }

  /** Removes one of the person's own AI app connections; false when there is no such live one. */
  async revokeConnection(userId: string, id: string): Promise<boolean> {
    const rows = await this.db.global((tx) =>
      tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'mcp_removed' })
        .where(
          and(
            eq(sessions.id, id),
            eq(sessions.userId, userId),
            eq(sessions.kind, 'mcp'),
            isNull(sessions.revokedAt),
          ),
        )
        .returning({ id: sessions.id }),
    );
    return rows.length > 0;
  }

  /**
   * The same sign-in under a new token, for the organization's own address (cookies are per host).
   * The old token is revoked in the same transaction, so this works once. Null when the session is
   * no longer live.
   */
  async move(sessionId: string, ip?: string, userAgent?: string): Promise<string | null> {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    return this.db.global(async (tx) => {
      const [old] = await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'moved_address' })
        .where(
          and(
            eq(sessions.id, sessionId),
            eq(sessions.kind, 'web'),
            isNull(sessions.revokedAt),
            sql`${sessions.idleExpiresAt} > now()`,
            sql`${sessions.absoluteExpiresAt} > now()`,
          ),
        )
        .returning();
      if (!old) return null;
      await tx.insert(sessions).values({
        tokenHash: hashToken(token),
        userId: old.userId,
        activeInstitutionId: old.activeInstitutionId,
        membershipId: old.membershipId,
        activeCampusId: old.activeCampusId,
        mfaVerifiedAt: old.mfaVerifiedAt,
        ip,
        userAgent: userAgent?.slice(0, 300),
        idleExpiresAt: new Date(Math.min(now.getTime() + IDLE_MS, old.absoluteExpiresAt.getTime())),
        absoluteExpiresAt: old.absoluteExpiresAt,
      });
      return token;
    });
  }

  revoke(sessionId: string, reason: string): Promise<void> {
    return this.db.global(async (tx) => {
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: reason })
        .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
    });
  }

  /** "Log out everywhere", password change, membership removal. Optionally keep one session. */
  revokeAllForUser(userId: string, reason: string, exceptSessionId?: string): Promise<void> {
    return this.db.global(async (tx) => {
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: reason })
        .where(
          and(
            eq(sessions.userId, userId),
            isNull(sessions.revokedAt),
            exceptSessionId ? ne(sessions.id, exceptSessionId) : sql`true`,
          ),
        );
    });
  }
}
