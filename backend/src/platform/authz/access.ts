import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { McpGate } from '../../modules/mcp/mcp-gate.js';
import type { Env } from '../config/env.js';
import { ENV } from '../config/tokens.js';
import { AppError } from '../errors/app-error.js';
import { RateLimits } from '../http/rate-limits.js';
import { SecurityService } from '../security/security.service.js';
import type { Permission } from './permissions.js';

export interface AuthContext {
  sessionId: string;
  userId: string;
  /** When this session ends regardless of activity; a token rotation keeps it. */
  absoluteExpiresAt?: Date;
  institutionId?: string;
  institutionSlug?: string;
  membershipId?: string;
  permissions: ReadonlySet<string>;
  mfaVerified: boolean;
  /** When this session last proved the password (sign-in or step-up); see @StepUp(). */
  stepUpAt?: Date;
  /** True when any of the membership's roles requires MFA. */
  mfaRequired: boolean;
  /** Role keys of the active membership (owner, teacher, student, guardian, ...). */
  roles: string[];
  /** Temporary password issued by an administrator: only change-password/me/logout are allowed. */
  mustChangePassword: boolean;
  /** Active campus; null at organization level or when the member has no campus (guardians). */
  campusId: string | null;
  /** True only at organization level (org-wide role, 2+ campuses). */
  orgLevel: boolean;
  /** Whether POST /auth/scope may choose organization level. */
  canOrgLevel: boolean;
  /** Campuses this member may switch into. */
  campuses: { id: string; name: string }[];
  /** A graduated student (membership `alumni`): may look at their records, change nothing. */
  readOnly?: boolean;
  /** Request made through an AI app connection (Edura MCP): read-only. */
  viaMcp?: boolean;
}

/** Writes an alumni session may still make: its own account, the assistant, notifications read. */
const READ_ONLY_WRITES = /^\/v1\/(auth\/|assistant\/ask$|communications\/notifications\/)/;

export type Access =
  | { kind: 'public' }
  | { kind: 'session' }
  | { kind: 'permission'; permission: Permission };

export const ACCESS_KEY = 'edura:access';
export const ALLOW_PASSWORD_CHANGE_KEY = 'edura:allow-password-change';

export const LIVE_WRITES_KEY = 'edura:live-writes';
/**
 * A live-room route (whiteboard strokes, chat, video signalling): counted against the roomier
 * liveWrites ceiling instead of userWrites, which a teacher drawing at the board would exhaust.
 */
export const LiveWrites = () => SetMetadata(LIVE_WRITES_KEY, true);

export const STEP_UP_KEY = 'edura:step-up';
/** How long a sign-in or a password confirmation counts for a @StepUp() route. */
export const STEP_UP_WINDOW_MS = 10 * 60_000;
/** The same while the person's own heat is hot or burning (Layer 3). */
export const HOT_STEP_UP_WINDOW_MS = 60_000;
/**
 * A risky action (roles, someone else's password, where families pay, administrators, bulk voucher
 * delete): the password must have been proved within STEP_UP_WINDOW_MS, else AUTH_STEP_UP_REQUIRED
 * and the client asks for it (POST /v1/auth/step-up) and retries. Security spec, Layer 2.
 */
export const StepUp = (watch?: 'risky' | 'export') => SetMetadata(STEP_UP_KEY, watch ?? true);

/** Marks the few routes usable while a temporary password is still in place. */
export const AllowWhilePasswordChangeRequired = () => SetMetadata(ALLOW_PASSWORD_CHANGE_KEY, true);

/** Every route MUST carry exactly one of these. A route with none is rejected at boot and at request time. */
export const Public = () => SetMetadata(ACCESS_KEY, { kind: 'public' } satisfies Access);
export const SessionOnly = () => SetMetadata(ACCESS_KEY, { kind: 'session' } satisfies Access);
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ACCESS_KEY, { kind: 'permission', permission } satisfies Access);

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    /** Set by @StepUp('risky' | 'export'): the response observer scores it (Layer 3). */
    watch?: 'risky' | 'export';
  }
}

export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<FastifyRequest>().auth;
  if (!auth) throw new AppError('AUTH_UNAUTHENTICATED');
  return auth;
});

export interface ResolveOpts {
  /** Resolve an AI app key (kind 'mcp'); without it only browser sessions resolve. */
  mcp?: boolean;
  /** MCP only: answer as the user's membership in this institute (code), not the default one. */
  school?: string;
}
export interface SessionResolver {
  resolve(token: string, opts?: ResolveOpts): Promise<AuthContext | null>;
}
export const SESSION_RESOLVER = Symbol('SESSION_RESOLVER');

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SESSION_RESOLVER) private readonly sessions: SessionResolver,
    @Inject(ENV) private readonly env: Env,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(McpGate) private readonly mcp: McpGate,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!access) throw new AppError('AUTHZ_ROUTE_UNDECLARED'); // deny by default
    if (access.kind === 'public') {
      // The gate (app.ts) lets any request with a session cookie through, so a banned scanner
      // could send a made-up cookie: public routes (sign-in, sign-up, keys) check the ban here.
      const req = ctx.switchToHttp().getRequest<FastifyRequest>();
      const probe = req.url === '/healthz' || req.url === '/readyz';
      const wait = probe ? 0 : this.security.banRemainingS(req.ip);
      if (wait > 0) throw new AppError('RATE_LIMITED', undefined, wait);
      return true;
    }

    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const token = req.cookies?.[this.env.SESSION_COOKIE_NAME];
    // Only the MCP endpoint's own in-process replays carry the gate secret (modules/mcp).
    const viaMcp = this.mcp.matches(req.headers[McpGate.HEADER]);
    const school = viaMcp ? req.headers[McpGate.SCHOOL] : undefined;
    const auth = token
      ? await this.sessions.resolve(token, {
          mcp: viaMcp,
          school: typeof school === 'string' && school ? school : undefined,
        })
      : null;
    if (!auth) throw new AppError('AUTH_UNAUTHENTICATED');
    // Known from here even when a check below refuses: the response observer scores who was refused.
    req.auth = auth;
    if (
      auth.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_PASSWORD_CHANGE_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    ) {
      throw new AppError('AUTH_PASSWORD_CHANGE_REQUIRED');
    }
    // AI app connections only ever read (spec 2026-11-30 §4).
    if (auth.viaMcp && !['GET', 'HEAD'].includes(req.method))
      throw new AppError('AUTHZ_PERMISSION_DENIED');

    // Per-user, per-tenant and per-user-writes ceilings (the per-IP one runs before authentication).
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (auth.readOnly && write && !READ_ONLY_WRITES.test(req.url.split('?')[0] ?? ''))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    const live = this.reflector.getAllAndOverride<boolean | undefined>(LIVE_WRITES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    for (const [limiter, key] of [
      [this.limits.user, auth.userId],
      [this.limits.tenant, auth.institutionId],
      [live ? this.limits.liveWrites : this.limits.userWrites, write ? auth.userId : undefined],
    ] as const) {
      if (!key) continue;
      const r = limiter.check(key);
      if (!r.allowed) {
        // Only the bulk-read and write ceilings say something about the person; the organization's
        // is everybody's and the live-room one is hit by a teacher drawing on the whiteboard.
        if (limiter === this.limits.user || limiter === this.limits.userWrites)
          this.security.userEvent(auth.userId, 'rateLimited');
        throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
      }
    }

    // A client-supplied tenant is only a selector; it must match the verified session tenant.
    const selector = req.headers['x-tenant'];
    if (selector !== undefined) {
      const s = Array.isArray(selector) ? selector[0] : selector;
      if (s !== auth.institutionId && s !== auth.institutionSlug) {
        throw new AppError('TENANT_MISMATCH');
      }
    }

    if (access.kind === 'permission') {
      if (!auth.institutionId) throw new AppError('TENANT_NOT_SELECTED');
      if (auth.mfaRequired && !auth.mfaVerified)
        throw new AppError('AUTH_MFA_VERIFICATION_REQUIRED');
      if (!auth.permissions.has(access.permission)) throw new AppError('AUTHZ_PERMISSION_DENIED');
      const stepUp = this.reflector.getAllAndOverride<boolean | 'risky' | 'export' | undefined>(
        STEP_UP_KEY,
        [ctx.getHandler(), ctx.getClass()],
      );
      if (stepUp) {
        if (typeof stepUp === 'string') req.watch = stepUp;
        const ms = this.security.userHot(auth.userId) ? HOT_STEP_UP_WINDOW_MS : STEP_UP_WINDOW_MS;
        if (!(auth.stepUpAt && Date.now() - auth.stepUpAt.getTime() <= ms))
          throw new AppError('AUTH_STEP_UP_REQUIRED');
      }
    }

    // Spec §4.4: at organization level an add form may say which campus the new record belongs to
    // (`campusId` in the body). Narrowing only, and only into a campus this member may switch into;
    // left out, the record stays at organization level (an org default is then shared by all
    // campuses, and a campus-owned record is refused by the database: fail closed).
    const picked = (req.body as { campusId?: unknown } | undefined)?.campusId;
    if (
      write &&
      access.kind === 'permission' &&
      auth.orgLevel &&
      typeof picked === 'string' &&
      picked
    ) {
      if (!auth.campuses.some((c) => c.id === picked)) throw new AppError('CAMPUS_NOT_ALLOWED');
      req.auth = { ...auth, orgLevel: false, campusId: picked };
    }
    return true;
  }
}
