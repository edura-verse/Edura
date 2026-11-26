import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { AuthContext, SessionResolver } from '../../../platform/authz/access.js';
import { TtlCache } from '../../../platform/cache/ttl-cache.js';
import { Db } from '../../../platform/db/db.js';
import { TenancyService } from '../../tenancy/application/tenancy.service.js';
import { institutions, memberships } from '../../tenancy/infrastructure/schema.js';
import { credentials, sessions, users } from '../infrastructure/schema.js';
import { canUseOrgLevel, pickLevel } from './campus-level.js';

// ponytail: fixed lifetimes; make per-institution (within platform bounds) when settings land.
const IDLE_MS = 8 * 60 * 60 * 1000;
const ABSOLUTE_MS = 24 * 60 * 60 * 1000;
const TOUCH_AFTER_MS = 60 * 1000;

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

@Injectable()
export class AccessCache extends TtlCache<TenantAccess> {
  constructor() {
    super(ACCESS_TTL_MS);
  }
  /** Call after any change to who holds which role in an institution. */
  forgetInstitution(institutionId: string): void {
    this.deletePrefix(`${institutionId}:`);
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
}

@Injectable()
export class SessionService implements SessionResolver {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(AccessCache) private readonly accessCache: AccessCache,
  ) {}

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
          absoluteExpiresAt: new Date(now + ABSOLUTE_MS),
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
  async resolve(token: string): Promise<AuthContext | null> {
    const now = new Date();
    const found = await this.db.global(async (tx) => {
      const [s] = await tx
        .select({
          session: sessions,
          userStatus: users.status,
          mustChange: credentials.mustChangePassword,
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
      let live: { slug: string; status: string } | undefined;
      if (session.activeInstitutionId && session.membershipId) {
        // Re-verify on every request (never cached): membership and institution still active.
        [live] = await tx
          .select({ slug: institutions.slug, status: memberships.status })
          .from(memberships)
          .innerJoin(institutions, eq(institutions.id, memberships.institutionId))
          .where(
            and(
              eq(memberships.id, session.membershipId),
              eq(memberships.userId, session.userId),
              eq(memberships.institutionId, session.activeInstitutionId),
              inArray(memberships.status, ['active', 'alumni']),
              eq(institutions.status, 'active'),
            ),
          );
        if (!live) return null;
      }
      if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
        await tx
          .update(sessions)
          .set({
            lastSeenAt: now,
            idleExpiresAt: new Date(
              Math.min(now.getTime() + IDLE_MS, session.absoluteExpiresAt.getTime()),
            ),
          })
          .where(eq(sessions.id, session.id));
      }
      return { session, mustChange: s.mustChange, live };
    });
    if (!found) return null;
    const { session, live } = found;

    let ctx: AuthContext = {
      sessionId: session.id,
      userId: session.userId,
      permissions: new Set(),
      mfaVerified: Boolean(session.mfaVerifiedAt),
      mfaRequired: false,
      roles: [],
      mustChangePassword: found.mustChange ?? false,
      campusId: null,
      orgLevel: false,
      canOrgLevel: false,
      campuses: [],
    };
    if (session.activeInstitutionId && session.membershipId && live) {
      const institutionId = session.activeInstitutionId;
      const membershipId = session.membershipId;
      const access = await this.accessCache.getOrLoad(
        `${institutionId}:${membershipId}:${session.userId}:${session.activeCampusId ?? ''}`,
        () =>
          this.tenantAccess(session.userId, institutionId, membershipId, session.activeCampusId),
      );
      ctx = { ...ctx, ...access, institutionId, institutionSlug: live.slug, membershipId };
      if (live.status === 'alumni') ctx.readOnly = true;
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
