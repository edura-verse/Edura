import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, Public, SessionOnly } from '../../../platform/authz/access.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { RateLimits } from '../../../platform/http/rate-limits.js';
import { AuthService } from '../application/auth.service.js';
import { MfaService } from '../application/mfa.service.js';
import { SessionService } from '../application/sessions.service.js';

/** One definition for set AND clear: a `__Host-` cookie is ignored by browsers unless Secure. */
export const sessionCookieOptions = (env: Pick<Env, 'NODE_ENV'>) =>
  ({
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  }) as const;

const loginBody = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(256),
  institutionSlug: z.string().max(60).optional(),
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  recoveryCode: z.string().max(20).optional(),
});
const confirmBody = z.object({ code: z.string().regex(/^\d{6}$/) });
const switchBody = z.object({ institutionId: z.string().uuid() });

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(ENV) private readonly env: Env,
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
    const idKey = `${req.ip}|${body.email.toLowerCase()}`;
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

  @SessionOnly()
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
  @Get('me')
  me(@Auth() auth: AuthContext) {
    return {
      userId: auth.userId,
      institutionId: auth.institutionId ?? null,
      institutionSlug: auth.institutionSlug ?? null,
      permissions: [...auth.permissions].sort(),
      mfaRequired: auth.mfaRequired,
      mfaVerified: auth.mfaVerified,
    };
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
