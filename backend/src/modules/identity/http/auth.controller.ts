import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, Public, SessionOnly } from '../../../platform/authz/access.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { AuthService } from '../application/auth.service.js';
import { MfaService } from '../application/mfa.service.js';
import { SessionService } from '../application/sessions.service.js';
import { RateLimiter } from './rate-limit.js';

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
  private readonly byIdentity = new RateLimiter(10, 15 * 60_000);
  private readonly byIp = new RateLimiter(60, 15 * 60_000);

  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MfaService) private readonly mfa: MfaService,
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
    if (!this.byIp.take(req.ip) || !this.byIdentity.take(idKey)) {
      throw new HttpException('rate_limited', 429);
    }
    const r = await this.auth.login(body, { ip: req.ip, userAgent: req.headers['user-agent'] });
    this.byIdentity.reset(idKey);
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
    void reply.clearCookie(this.env.SESSION_COOKIE_NAME, { path: '/' });
  }

  @SessionOnly()
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@Auth() auth: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    await this.sessions.revokeAllForUser(auth.userId, 'logout_all');
    void reply.clearCookie(this.env.SESSION_COOKIE_NAME, { path: '/' });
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
  async mfaConfirm(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const { code } = confirmBody.parse(raw);
    return { recoveryCodes: await this.mfa.confirm(auth, code) };
  }

  private setCookie(reply: FastifyReply, token: string): void {
    void reply.setCookie(this.env.SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 24 * 60 * 60,
    });
  }
}
