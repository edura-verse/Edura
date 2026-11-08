import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AllowWhilePasswordChangeRequired,
  Auth,
  type AuthContext,
  Public,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { TtlCache } from '../../../platform/cache/ttl-cache.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { RateLimits } from '../../../platform/http/rate-limits.js';
import { AuthService } from '../application/auth.service.js';
import { MfaService } from '../application/mfa.service.js';
import { SessionService } from '../application/sessions.service.js';
import { SIGN_IN_DOORS } from '../application/sign-in-door.js';

const NAMES_TTL_MS = 30_000;
const names = new TtlCache<{ name?: string; institution?: string }>(NAMES_TTL_MS);

/** One definition for set AND clear: a `__Host-` cookie is ignored by browsers unless Secure. */
export const sessionCookieOptions = (env: Pick<Env, 'NODE_ENV'>) =>
  ({
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  }) as const;

const code6 = z.string().regex(/^\d{6}$/);
// Either email + password (teachers, guardians, administrators) or school code + username +
// password (students). Exactly one identity form must be given.
const loginBody = z
  .object({
    email: z.string().email().max(254).optional(),
    school: z.string().max(60).optional(),
    username: z.string().max(60).optional(),
    password: z.string().min(1).max(256),
    institutionSlug: z.string().max(60).optional(),
    code: code6.optional(),
    recoveryCode: z.string().max(20).optional(),
    door: z.enum(SIGN_IN_DOORS).optional(),
  })
  .refine((b) => Boolean(b.email) !== Boolean(b.school && b.username), {
    message: 'give an email, or a school code and username',
  });
const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(10).max(256),
});
const confirmBody = z.object({ code: z.string().regex(/^\d{6}$/) });
const switchBody = z.object({ institutionId: z.string().uuid() });
const scopeBody = z.object({ campusId: z.string().uuid().nullable() });

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(ENV) private readonly env: Env,
    @Inject(Db) private readonly db: Db,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const body = loginBody.parse(raw);
    const idKey = `${req.ip}|${(body.email ?? `${body.school}/${body.username}`).toLowerCase()}`;
    const ipLimit = this.limits.loginIp.check(req.ip);
    const idLimit = this.limits.loginIdentity.check(idKey);
    if (!ipLimit.allowed || !idLimit.allowed) {
      throw new AppError(
        'RATE_LIMITED',
        undefined,
        Math.max(ipLimit.retryAfterS, idLimit.retryAfterS),
      );
    }
    const r = await this.auth.login(body, { ip: req.ip, userAgent: req.headers['user-agent'] });
    this.limits.loginIdentity.reset(idKey);
    this.setCookie(reply, r.token);
    return {
      user: { id: r.user.id, displayName: r.user.displayName },
      active: r.active,
      memberships: r.memberships,
    };
  }

  @SessionOnly()
  @Post('switch')
  @HttpCode(200)
  async switch(
    @Auth() auth: AuthContext,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { institutionId } = switchBody.parse(raw);
    const r = await this.auth.switchInstitution(auth, institutionId, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setCookie(reply, r.token);
    return { active: r.active };
  }

  /** Spec §4.2: switch campus or organization level (server-validated; token rotated). */
  @SessionOnly()
  @Post('scope')
  @HttpCode(200)
  async scope(
    @Auth() auth: AuthContext,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { campusId } = scopeBody.parse(raw);
    const r = await this.auth.switchCampus(auth, campusId, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setCookie(reply, r.token);
    return { campusId };
  }

  @SessionOnly()
  @AllowWhilePasswordChangeRequired()
  @Post('logout')
  @HttpCode(204)
  async logout(@Auth() auth: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    await this.sessions.revoke(auth.sessionId, 'logout');
    void reply.clearCookie(this.env.SESSION_COOKIE_NAME, sessionCookieOptions(this.env));
  }

  @SessionOnly()
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@Auth() auth: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    await this.sessions.revokeAllForUser(auth.userId, 'logout_all');
    void reply.clearCookie(this.env.SESSION_COOKIE_NAME, sessionCookieOptions(this.env));
  }

  @SessionOnly()
  @AllowWhilePasswordChangeRequired()
  @Get('me')
  async me(@Auth() auth: AuthContext) {
    // Display details for the app bar. Cosmetic, so a rename shows within NAMES_TTL_MS.
    const { name, institution } = await names.getOrLoad(
      `${auth.userId}:${auth.institutionId ?? ''}`,
      async () => ({
        name: (
          await this.db.global((tx) =>
            tx.execute<{ name: string }>(
              sql`select display_name as name from users where id = ${auth.userId}`,
            ),
          )
        ).rows[0]?.name,
        institution: auth.institutionId
          ? (
              await this.db.withTenant(
                // institution_settings is org-only
                {
                  tenantId: auth.institutionId,
                  actorUserId: auth.userId,
                  campus: ALL_CAMPUSES,
                },
                (tx) =>
                  tx.execute<{ name: string }>(sql`
                  select coalesce((select display_name from institution_settings), i.legal_name) as name
                  from institutions i where i.id = ${auth.institutionId}`),
              )
            ).rows[0]?.name
          : undefined,
      }),
    );
    return {
      displayName: name ?? '',
      institutionName: institution ?? null,
      userId: auth.userId,
      institutionId: auth.institutionId ?? null,
      institutionSlug: auth.institutionSlug ?? null,
      permissions: [...auth.permissions].sort(),
      mfaRequired: auth.mfaRequired,
      mfaVerified: auth.mfaVerified,
      mustChangePassword: auth.mustChangePassword,
      roles: auth.roles,
      campus: auth.campuses.find((c) => c.id === auth.campusId) ?? null,
      campuses: auth.campuses,
      orgLevel: auth.orgLevel,
      canOrgLevel: auth.canOrgLevel,
    };
  }

  @SessionOnly()
  @AllowWhilePasswordChangeRequired()
  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @Auth() auth: AuthContext,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const body = changePasswordBody.parse(raw);
    const limit = this.limits.mfaConfirm.check(`pw:${auth.userId}`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    const session = await this.auth.changePassword(auth, body.currentPassword, body.newPassword, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.limits.mfaConfirm.reset(`pw:${auth.userId}`);
    this.setCookie(reply, session.token);
  }

  @SessionOnly()
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@Auth() auth: AuthContext) {
    return this.mfa.setup(auth.userId);
  }

  @SessionOnly()
  @Post('mfa/confirm')
  @HttpCode(200)
  async mfaConfirm(
    @Auth() auth: AuthContext,
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { code } = confirmBody.parse(raw);
    const limit = this.limits.mfaConfirm.check(auth.userId);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    const recoveryCodes = await this.mfa.confirm(auth, code);
    this.limits.mfaConfirm.reset(auth.userId);
    // Privilege change => new session token; every other session of this user is revoked.
    const rotated = await this.auth.rotateAfterMfa(auth, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setCookie(reply, rotated.token);
    return { recoveryCodes };
  }

  private setCookie(reply: FastifyReply, token: string): void {
    void reply.setCookie(this.env.SESSION_COOKIE_NAME, token, {
      ...sessionCookieOptions(this.env),
      maxAge: 24 * 60 * 60,
    });
  }
}
