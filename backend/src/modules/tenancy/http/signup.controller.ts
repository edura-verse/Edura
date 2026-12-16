import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public } from '../../../platform/authz/access.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { ipKey } from '../../../platform/http/rate-limit.js';
import { RateLimits } from '../../../platform/http/rate-limits.js';
import { phone } from '../../academics/http/schemas.js';
import { BillingService } from '../../billing/application/billing.service.js';
import { headcount, planKey } from '../../billing/http/billing.controller.js';
import { AuthService } from '../../identity/application/auth.service.js';
import { sessionCookieOptions } from '../../identity/http/auth.controller.js';
import { TenancyService } from '../application/tenancy.service.js';

// Codes that would look official or collide with routes/subdomains. The web app shows a signed-in
// organization at /<code>, so every top-level page segment of the web app is reserved too.
export const RESERVED = new Set([
  'store',
  'quotes',
  'academics',
  'account',
  'admin',
  'administrator',
  'admissions', // os-s5
  'enquire', // os-s5
  'api',
  'app',
  'assessments',
  'attendance',
  'auth',
  'billing',
  'change-password',
  'communications',
  'courses',
  'dashboard',
  'edura',
  'fees',
  'finance',
  'help',
  'home',
  'how-it-works',
  'inventory', // os-s8
  'login',
  'mail',
  'meet',
  'meetings',
  'people',
  'platform',
  'pricing',
  'reports', // os-s10
  'requisitions',
  'results',
  'root',
  'security',
  'signup',
  'staff',
  'status',
  'students',
  'support',
  'system',
  'verify-email',
  'www',
  // Infrastructure names: a school code is also its web address <code>.<SITE_DOMAIN>.
  'assets',
  'blog',
  'cdn',
  'dev',
  'docs',
  'ftp',
  'imap',
  'ns1',
  'ns2',
  'pop',
  'portal',
  'smtp',
  'staging',
  'static',
  'test',
]);

const signupBody = z
  .object({
    organizationName: z.string().trim().min(2).max(120),
    type: z.enum(['school', 'college', 'academy', 'tuition_center', 'institute', 'other']),
    // Same shape as the institutions_slug_format database check.
    schoolCode: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/)
      .refine((c) => !RESERVED.has(c), 'reserved'),
    // Where the organization is and how to reach it (owner request 2026-12-09): Edura has these
    // before anyone gets in. Saved as the school's settings, which the school can edit later.
    address: z.string().trim().min(5).max(500),
    city: z.string().trim().min(2).max(100),
    phone,
    contactEmail: z.string().trim().email().max(254),
    adminName: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(254),
    password: z.string().min(10).max(256),
    // The plan picked at registration: the organization starts a 14-day free trial of it (owner
    // 2026-12-09; there is no Free plan).
    planKey: planKey.default('basic'),
    // How many students and teachers the organization expects (recorded; need not fit the plan).
    ...headcount.shape,
  })
  .refine((b) => b.password.toLowerCase() !== b.email.toLowerCase(), {
    path: ['password'],
    message: 'must not equal the email address',
  });

@Controller('signup')
export class SignupController {
  constructor(
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(ENV) private readonly env: Env,
    @Inject(BillingService) private readonly billing: BillingService,
  ) {}

  /** Registers an organization and its administrator, then signs the administrator in. */
  @Public()
  @Post()
  @HttpCode(201)
  async signup(
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const body = signupBody.parse(raw);
    const limit = this.limits.signupIp.check(ipKey(req.ip));
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);

    const count = { students: body.students, teachers: body.teachers };
    await this.billing.assertSignupPlan(body.planKey);

    const org = await this.tenancy.signUpInstitution({
      slug: body.schoolCode,
      legalName: body.organizationName,
      type: body.type,
      owner: { email: body.email, displayName: body.adminName, password: body.password },
    });
    await this.tenancy.saveContact(org.institutionId, org.userId, {
      address: body.address,
      city: body.city,
      phone: body.phone,
      email: body.contactEmail.toLowerCase(),
    });
    await this.billing.signUp(org.institutionId, org.userId, body.planKey, count);
    const r = await this.auth.login(
      { email: body.email, password: body.password, institutionSlug: body.schoolCode },
      { ip: req.ip, userAgent: req.headers['user-agent'] },
    );
    void reply.setCookie(this.env.SESSION_COOKIE_NAME, r.token, {
      ...sessionCookieOptions(this.env),
      maxAge: 24 * 60 * 60,
    });
    return { active: r.active };
  }
}
