import 'reflect-metadata';
import fastifyCookie from '@fastify/cookie';
import {
  Body,
  type CanActivate,
  Controller,
  createParamDecorator,
  Delete,
  type ExecutionContext,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { PortalKeys } from './modules/mcp/portal-keys.js';
import { PORTAL_INSTRUCTIONS, portalTools } from './modules/mcp/portal-tools.js';
import { handleRpc } from './modules/mcp/rpc.js';
import { PortalService, type Staff } from './modules/portal/application/portal.service.js';
import { SecretBox } from './platform/crypto/secretbox.js';
import { createDb } from './platform/db/db.js';
import { createEmail } from './platform/email/email.js';
import { AppError, problem } from './platform/errors/app-error.js';
import { ProblemFilter } from './platform/http/problem.js';
import { ipKey, RateLimiter } from './platform/http/rate-limit.js';

/**
 * Edura's internal portal API (spec 2026-11-09 Q6/Q7): a separate process, the only one holding the
 * platform database role, listening on loopback. The web app forwards the hidden PORTAL_PATH to it.
 */
const env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORTAL_PORT: z.coerce.number().int().positive().default(4100),
    PORTAL_HOST: z.string().default('127.0.0.1'),
    DATABASE_URL: z.string().min(1),
    PLATFORM_DATABASE_URL: z.string().min(1),
    DATABASE_SSL: z.enum(['disable', 'require']).default('disable'),
    APP_ENCRYPTION_KEY: z.string().min(1),
    // Sign-in codes are emailed through Resend (no key: printed here in development only).
    RESEND_API_KEY: z.string().optional(),
    MAIL_FROM: z.string().optional(),
    WEB_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((v) => v.split(',').map((s) => s.trim())),
  })
  .parse(process.env);

const COOKIE = 'edura_portal';
const SERVICE = Symbol('PortalService');
const KEYS = Symbol('PortalKeys');
const loginLimit = new RateLimiter(20, 15 * 60_000); // sign-in steps per IP
const ipLimit = new RateLimiter(300, 60_000); // every request per IP
const mcpLimit = new RateLimiter(30, 60_000); // AI app tool calls per staff member

const StaffParam = createParamDecorator(
  (_d: unknown, ctx: ExecutionContext) =>
    (ctx.switchToHttp().getRequest<FastifyRequest>() as FastifyRequest & { staff: Staff }).staff,
);

@Injectable()
class StaffGuard implements CanActivate {
  constructor(@Inject(SERVICE) private readonly svc: PortalService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<FastifyRequest & { staff?: Staff }>();
    const staff = await this.svc.session(req.cookies?.[COOKIE]);
    if (!staff) throw new AppError('AUTH_UNAUTHENTICATED');
    req.staff = staff;
    return true;
  }
}

const uid = z.string().uuid();
const sixDigits = z.string().regex(/^\d{6}$/);
const meta = (req: FastifyRequest) => ({ ip: req.ip, ua: req.headers['user-agent'] });
function limitLogin(ip: string) {
  const limit = loginLimit.check(ip);
  if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
}
function setSession(reply: FastifyReply, s: { token: string; maxAgeS: number }) {
  void reply.setCookie(COOKIE, s.token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: s.maxAgeS,
  });
}
const qr = z
  .string()
  .max(700_000)
  .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, 'must be a PNG or JPEG image');

@Controller('portal')
class PortalController {
  constructor(
    @Inject(SERVICE) private readonly svc: PortalService,
    @Inject(KEYS) private readonly keys: PortalKeys,
  ) {}

  /** Step 1: email + password. A code is emailed; the reply says whether an authenticator is set up. */
  @Post('auth/login')
  @HttpCode(200)
  login(@Body() raw: unknown, @Req() req: FastifyRequest) {
    limitLogin(ipKey(req.ip));
    const b = z
      .object({ email: z.string().email().max(254), password: z.string().min(1).max(256) })
      .parse(raw);
    return this.svc.login(b.email, b.password);
  }

  /** Step 2: the emailed code (+ the authenticator code once set up). First sign-in: setup details. */
  @Post('auth/verify')
  @HttpCode(200)
  async verify(
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    limitLogin(ipKey(req.ip));
    const b = z
      .object({ challengeId: uid, emailCode: sixDigits, totpCode: sixDigits.optional() })
      .parse(raw);
    const r = await this.svc.verify(b.challengeId, b.emailCode, b.totpCode, meta(req));
    if ('setup' in r) return { setup: r.setup };
    setSession(reply, r.session);
    return { ok: true };
  }

  /** Step 3, first sign-in only: a code from the authenticator just added confirms it. */
  @Post('auth/setup')
  @HttpCode(200)
  async setup(
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    limitLogin(ipKey(req.ip));
    const b = z.object({ challengeId: uid, totpCode: sixDigits }).parse(raw);
    setSession(
      reply,
      (await this.svc.confirmAuthenticator(b.challengeId, b.totpCode, meta(req))).session,
    );
    return { ok: true };
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const t = req.cookies?.[COOKIE];
    if (t) await this.svc.logout(t);
    void reply.clearCookie(COOKIE, { path: '/' });
  }

  @UseGuards(StaffGuard)
  @Get('auth/me')
  me(@StaffParam() s: Staff) {
    return s;
  }

  @UseGuards(StaffGuard)
  @Get('quotes')
  quotes(@StaffParam() s: Staff, @Query('status') status?: string) {
    const st = z
      .enum(['submitted', 'approved', 'returned'])
      .optional()
      .parse(status || undefined);
    return this.svc.listQuotes(s, st);
  }

  @UseGuards(StaffGuard)
  @Get('quotes/:id')
  quote(@StaffParam() s: Staff, @Param('id') id: string) {
    return this.svc.getQuote(s, uid.parse(id));
  }

  @UseGuards(StaffGuard)
  @Get('quotes/:id/proof')
  async quoteProof(
    @StaffParam() s: Staff,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = await this.svc.quoteProof(s, uid.parse(id));
    reply.header('content-type', p.type).header('content-disposition', 'inline');
    reply.header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store');
    return new StreamableFile(p.file);
  }

  @UseGuards(StaffGuard)
  @Post('quotes/:id/approve')
  @HttpCode(200)
  approve(@StaffParam() s: Staff, @Param('id') id: string, @Body() raw: unknown) {
    const b = z
      .object({
        paymentReference: z.string().trim().min(2).max(120),
        note: z.string().trim().max(500).optional(),
      })
      .parse(raw);
    return this.svc.approve(s, uid.parse(id), b);
  }

  @UseGuards(StaffGuard)
  @Post('quotes/:id/return')
  @HttpCode(204)
  async sendBack(@StaffParam() s: Staff, @Param('id') id: string, @Body() raw: unknown) {
    const { reason } = z.object({ reason: z.string().trim().min(2).max(500) }).parse(raw);
    await this.svc.sendBack(s, uid.parse(id), reason);
  }

  @UseGuards(StaffGuard)
  @Delete('quotes/:id')
  @HttpCode(204)
  async remove(@StaffParam() s: Staff, @Param('id') id: string) {
    await this.svc.remove(s, uid.parse(id));
  }

  @UseGuards(StaffGuard)
  @Get('registrations')
  registrations(@StaffParam() s: Staff) {
    return this.svc.registrations(s);
  }

  @UseGuards(StaffGuard)
  @Get('plan-requests')
  planRequests(@StaffParam() s: Staff) {
    return this.svc.planRequests(s);
  }

  /** Payment verified: the school moves to the plan it asked for. */
  @UseGuards(StaffGuard)
  @Post('plan-requests/:institutionId/approve')
  @HttpCode(200)
  approvePlan(@StaffParam() s: Staff, @Param('institutionId') id: string, @Body() raw: unknown) {
    const b = z
      .object({
        // The plan shown on the page: approval fails if the school has changed its request since.
        planKey: z.string().regex(/^[a-z_]{2,30}$/),
        paymentReference: z.string().trim().min(2).max(120),
        note: z.string().trim().max(500).optional(),
      })
      .parse(raw);
    return this.svc.approvePlan(s, uid.parse(id), b);
  }

  @UseGuards(StaffGuard)
  @Post('plan-requests/:institutionId/decline')
  @HttpCode(204)
  async declinePlan(
    @StaffParam() s: Staff,
    @Param('institutionId') id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = z.object({ reason: z.string().trim().min(2).max(500) }).parse(raw);
    await this.svc.declinePlan(s, uid.parse(id), reason);
  }

  /** AI usage and estimated cost per day, feature and model. */
  @UseGuards(StaffGuard)
  @Get('ai-usage')
  aiUsage(@StaffParam() s: Staff) {
    return this.svc.aiUsage(s);
  }

  /** Staff AI app keys (spec 2026-11-30 §8). Creating one needs a full portal sign-in. */
  @UseGuards(StaffGuard)
  @Get('ai-keys')
  aiKeys(@StaffParam() s: Staff) {
    return this.keys.list(s);
  }

  @UseGuards(StaffGuard)
  @Post('ai-keys')
  @HttpCode(201)
  createAiKey(@StaffParam() s: Staff, @Body() raw: unknown, @Req() req: FastifyRequest) {
    const { label } = z.object({ label: z.string().trim().min(1).max(60) }).parse(raw);
    return this.keys.create(s, label, meta(req));
  }

  @UseGuards(StaffGuard)
  @Delete('ai-keys/:id')
  @HttpCode(204)
  async removeAiKey(@StaffParam() s: Staff, @Param('id') id: string) {
    if (!(await this.keys.revoke(s, uid.parse(id)))) throw new AppError('RESOURCE_NOT_FOUND');
  }

  /** Read-only MCP endpoint for staff AI app keys (Bearer), stateless JSON-RPC. */
  @Get('mcp')
  mcpStream(@Res() reply: FastifyReply) {
    return reply.status(405).header('allow', 'POST').send();
  }

  @Post('mcp')
  async mcp(@Req() req: FastifyRequest, @Body() body: unknown, @Res() reply: FastifyReply) {
    const h = req.headers.authorization ?? '';
    const staff = h.startsWith('Bearer ') ? await this.keys.resolve(h.slice(7).trim()) : null;
    if (!staff)
      return reply
        .status(401)
        .header('www-authenticate', 'Bearer realm="edura-portal"')
        .send({ code: 'AUTH_UNAUTHENTICATED' });
    const lim = mcpLimit.check(staff.id);
    if (!lim.allowed)
      return reply
        .status(429)
        .header('retry-after', String(lim.retryAfterS))
        .send({ code: 'RATE_LIMITED' });
    const r = await handleRpc(
      body,
      portalTools(this.svc, staff),
      { name: 'edura-portal', version: '1' },
      PORTAL_INSTRUCTIONS,
    );
    return r.body === undefined
      ? reply.status(r.status).send()
      : reply.status(r.status).send(r.body);
  }

  @UseGuards(StaffGuard)
  @Get('settings')
  settings(@StaffParam() s: Staff) {
    return this.svc.settings(s);
  }

  @UseGuards(StaffGuard)
  @Put('settings')
  @HttpCode(204)
  async saveSettings(@StaffParam() s: Staff, @Body() raw: unknown) {
    const text = (n: number) => z.string().trim().max(n).nullable().optional();
    const b = z
      .object({
        paymentContact: text(120),
        paymentInstructions: text(1000),
        // Left out = keep the current image; null = remove it.
        paymentQr: qr.nullable().optional(),
      })
      .parse(raw);
    await this.svc.saveSettings(s, b);
  }
}

const db = createDb(env.DATABASE_URL, env.PLATFORM_DATABASE_URL, env.DATABASE_SSL);

@Module({
  controllers: [PortalController],
  providers: [
    {
      provide: SERVICE,
      useFactory: () =>
        new PortalService(db, new SecretBox(env.APP_ENCRYPTION_KEY), createEmail(env)),
    },
    { provide: KEYS, useFactory: () => new PortalKeys(db) },
    StaffGuard,
  ],
})
class PortalModule {}

const app = await NestFactory.create<NestFastifyApplication>(
  PortalModule,
  // Only the web app on this machine talks to it, so the forwarded address is believed from loopback.
  new FastifyAdapter({ trustProxy: ['127.0.0.1', '::1'], bodyLimit: 1024 * 1024 }),
  { logger: ['warn', 'error'] },
);
await app.register(fastifyCookie as never);
app.setGlobalPrefix('v1');
app.useGlobalFilters(new ProblemFilter());
const fastify = app.getHttpAdapter().getInstance();
fastify.addHook('onRequest', async (req, reply) => {
  const origin = req.headers.origin;
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const limited = !ipLimit.check(ipKey(req.ip)).allowed;
  if ((write && origin && !env.WEB_ORIGINS.includes(origin)) || limited) {
    return reply
      .status(limited ? 429 : 403)
      .header('content-type', 'application/problem+json')
      .send(problem(limited ? 'RATE_LIMITED' : 'ORIGIN_NOT_ALLOWED', undefined, req.id));
  }
});
fastify.addHook('onSend', async (_req, reply) => {
  reply.header('cache-control', 'no-store');
  reply.header('x-content-type-options', 'nosniff');
  reply.header('x-frame-options', 'DENY');
  reply.header('x-robots-tag', 'noindex, nofollow');
});
await app.listen(env.PORTAL_PORT, env.PORTAL_HOST);
console.log(`portal API on ${env.PORTAL_HOST}:${env.PORTAL_PORT}`);
