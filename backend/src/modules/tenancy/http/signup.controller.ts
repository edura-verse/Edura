import { createHmac, timingSafeEqual } from 'node:crypto';
import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public } from '../../../platform/authz/access.js';
import type { Env } from '../../../platform/config/env.js';
import { EMAIL, ENV, WHATSAPP_CODES } from '../../../platform/config/tokens.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import type { EmailPort } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { ipKey } from '../../../platform/http/rate-limit.js';
import { RateLimits } from '../../../platform/http/rate-limits.js';
import { NotOnWhatsAppError, type WhatsAppCodePort } from '../../../platform/whatsapp/codes.js';
import { phone } from '../../academics/http/schemas.js';
import { BillingService } from '../../billing/application/billing.service.js';
import { headcount, planKey } from '../../billing/http/billing.controller.js';
import { AuthService } from '../../identity/application/auth.service.js';
import { ContactStateService } from '../../identity/application/contact-state.service.js';
import { OtpService } from '../../identity/application/otp.service.js';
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
  'contact-changes',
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
  'internalportal',
  'ns1',
  'ns2',
  'pop',
  'portal',
  'smtp',
  'staging',
  'static',
  'test',
  'ai',
  'appraisals',
  'approvals',
  'discussions',
  'family',
  'hr',
  'learn',
  'learning',
  'leave',
  'messages',
  'pathways',
  'payroll',
  'play',
  'quizzes',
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
    // From POST /signup/email-code/verify: proves the owner's email got the code (needed when the
    // server can send email).
    emailProof: z.string().max(200).optional(),
    // The owner's own WhatsApp number and the proof it got the code (needed when the server has a
    // WhatsApp sender).
    ownerPhone: phone.optional(),
    phoneProof: z.string().max(200).optional(),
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

const email = z.string().trim().toLowerCase().email().max(254);
const CODE_PURPOSE = 'signup_email';
const PHONE_CODE_PURPOSE = 'signup_phone';
/** How long a confirmed email or number stays good for finishing the sign-up. */
const PROOF_TTL_MS = 60 * 60 * 1000;

@Controller('signup')
export class SignupController {
  private readonly proofKey: Buffer;
  private readonly phoneProofKey: Buffer;

  constructor(
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(ENV) private readonly env: Env,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(OtpService) private readonly otp: OtpService,
    // Null when email cannot be sent (production without a Resend key): then no code is asked.
    @Inject(EMAIL) private readonly mail: EmailPort | null,
    @Inject(SecretBox) box: SecretBox,
    // Null without a WhatsApp sender: then no number is asked to be confirmed.
    @Inject(WHATSAPP_CODES) private readonly whatsapp: WhatsAppCodePort | null,
    @Inject(ContactStateService) private readonly contact: ContactStateService,
  ) {
    this.proofKey = box.derive('signup-email-proof:v1');
    this.phoneProofKey = box.derive('signup-phone-proof:v1');
  }

  /** The sender, when sign-up asks for a code; null when it does not (off, or cannot send). */
  private codeSender(): EmailPort | null {
    return this.env.SIGNUP_EMAIL_CODE === 'on' ? this.mail : null;
  }

  private sign(key: Buffer, value: string, exp: number) {
    return createHmac('sha256', key).update(`${value}\0${exp}`).digest('hex');
  }

  private proof(key: Buffer, value: string) {
    const exp = Date.now() + PROOF_TTL_MS;
    return `${exp}.${this.sign(key, value, exp)}`;
  }

  private proofOk(key: Buffer, value: string, proof?: string) {
    const [exp, mac] = (proof ?? '').split('.');
    if (!exp || !mac || !(Number(exp) > Date.now())) return false;
    const want = Buffer.from(this.sign(key, value, Number(exp)), 'hex');
    const got = Buffer.from(mac, 'hex');
    return got.length === want.length && timingSafeEqual(got, want);
  }

  /**
   * Owner 2026-12-16: the owner's email is confirmed with a code before the organization is made.
   * `required: false` = this server cannot send email, so the sign-up goes ahead without a code.
   */
  @Public()
  @Post('email-code')
  @HttpCode(200)
  async sendCode(@Body() raw: unknown, @Req() req: FastifyRequest) {
    const to = z.object({ email }).parse(raw).email;
    const sender = this.codeSender();
    if (!sender) return { required: false };
    const wait = this.limits.signupCodeEmail.check(to);
    if (!wait.allowed) throw new AppError('RATE_LIMITED', undefined, wait.retryAfterS);
    const limit = this.limits.signupCodeIp.check(ipKey(req.ip));
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    const { id, code, expiresInS } = await this.otp.issue({
      purpose: CODE_PURPOSE,
      destination: to,
    });
    try {
      await sender.send({
        to,
        subject: 'Your Edura sign-up code',
        text: `Your Edura code is ${code}. Enter it on the sign-up page to finish registering your organization. It works for ${expiresInS / 60} minutes.\n\nIf you did not ask for it, you can ignore this email.`,
      });
    } catch {
      await this.otp.sendFailed(id);
      throw new AppError('EMAIL_NOT_SENT');
    }
    return { required: true, expiresInS };
  }

  /** Checks the code; the proof it returns lets the sign-up be retried for an hour without a new code. */
  @Public()
  @Post('email-code/verify')
  @HttpCode(200)
  async verifyCode(@Body() raw: unknown) {
    const b = z
      .object({
        email,
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/),
      })
      .parse(raw);
    if (!(await this.otp.verify({ purpose: CODE_PURPOSE, destination: b.email }, b.code)))
      throw new AppError('AUTH_EMAIL_CODE_INCORRECT');
    return { emailProof: this.proof(this.proofKey, b.email) };
  }

  /** The same for the owner's number, on WhatsApp. `required: false` = no sender, no code. */
  @Public()
  @Post('phone-code')
  @HttpCode(200)
  async sendPhoneCode(@Body() raw: unknown, @Req() req: FastifyRequest) {
    const { phone: to } = z.object({ phone }).parse(raw);
    if (!this.whatsapp) return { required: false };
    const wait = this.limits.signupCodeEmail.check(to);
    if (!wait.allowed) throw new AppError('RATE_LIMITED', undefined, wait.retryAfterS);
    const limit = this.limits.signupCodeIp.check(ipKey(req.ip));
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    const { id, code, expiresInS } = await this.otp.issue({
      purpose: PHONE_CODE_PURPOSE,
      destination: to,
    });
    try {
      await this.whatsapp.send({ to: to.slice(1), code, minutes: expiresInS / 60 });
    } catch (e) {
      // A number with no WhatsApp keeps counting, so numbers cannot be tried one after another.
      if (e instanceof NotOnWhatsAppError) throw new AppError('WHATSAPP_NUMBER_NOT_FOUND');
      await this.otp.sendFailed(id);
      throw new AppError('WHATSAPP_NOT_SENT');
    }
    return { required: true, expiresInS };
  }

  @Public()
  @Post('phone-code/verify')
  @HttpCode(200)
  async verifyPhoneCode(@Body() raw: unknown) {
    const b = z
      .object({
        phone,
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/),
      })
      .parse(raw);
    const request = { purpose: PHONE_CODE_PURPOSE, destination: b.phone };
    if (!(await this.otp.verify(request, b.code))) throw new AppError('AUTH_PHONE_CODE_INCORRECT');
    return { phoneProof: this.proof(this.phoneProofKey, b.phone) };
  }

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
    const address = body.email.toLowerCase();
    if (this.codeSender() && !this.proofOk(this.proofKey, address, body.emailProof))
      throw new AppError('AUTH_EMAIL_VERIFICATION_REQUIRED');
    const phoneChecked = Boolean(
      body.ownerPhone && this.proofOk(this.phoneProofKey, body.ownerPhone, body.phoneProof),
    );
    if (this.whatsapp && !phoneChecked) throw new AppError('AUTH_PHONE_VERIFICATION_REQUIRED');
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
    await this.contact.keepFromSignup(org.userId, {
      ...(this.codeSender() ? { email: address } : {}),
      // Kept even where it cannot be checked (no sender); it stays unconfirmed there.
      phone: body.ownerPhone?.slice(1),
      phoneChecked,
    });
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
