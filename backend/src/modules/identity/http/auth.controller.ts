import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AllowWhileEmailUnverified,
  AllowWhilePasswordChangeRequired,
  Auth,
  type AuthContext,
  Public,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { SharedCache } from '../../../platform/cache/shared-cache.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { ipKey } from '../../../platform/http/rate-limit.js';
import { RateLimits } from '../../../platform/http/rate-limits.js';
import { SecurityService } from '../../../platform/security/security.service.js';
import { BillingService } from '../../billing/application/billing.service.js';
import { toInternational } from '../../communications/domain/phone.js';
import { OrganizationsService } from '../../organizations/organizations.service.js';
import { ContactChangesService } from '../../people/application/contact-changes.service.js';
import { AccountService, mayEditAccount } from '../application/account.service.js';
import { AuthService } from '../application/auth.service.js';
import { ContactEmailService } from '../application/contact-email.service.js';
import { ContactPhoneService } from '../application/contact-phone.service.js';
import { ContactStateService } from '../application/contact-state.service.js';
import { MfaService } from '../application/mfa.service.js';
import { institutionScope, SessionService } from '../application/sessions.service.js';
import { SIGN_IN_DOORS } from '../application/sign-in-door.js';

const NAMES_TTL_MS = 30_000;
/**
 * The plan and organization summary in /auth/me. Display data (what to show in the app bar and
 * menu); every route still enforces its own permission and plan on the live data. A plan Edura
 * approves in the Super Admin portal shows within this.
 */
const ME_TTL_MS = 15_000;
/** The address confirmed at first sign-in (spec 2026-12-15 §2.3). */
const contactEmail = z.string().trim().toLowerCase().email().max(254);

/** One definition for set AND clear: a `__Host-` cookie is ignored by browsers unless Secure. */
export const sessionCookieOptions = (env: Pick<Env, 'NODE_ENV'>) =>
  ({
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  }) as const;

/** A ticket that carries a sign-in to the organization's own address; useless after a minute. */
const HANDOFF_MS = 60_000;
const HANDOFF_AAD = 'session-handoff:v1';
const redeemBody = z.object({ ticket: z.string().max(600), school: z.string().max(60) });

const code6 = z.string().regex(/^\d{6}$/);
// Refused here, before the 30-second wait starts, so a mistyped number can be corrected at once.
const contactPhone = z
  .string()
  .trim()
  .regex(/^\+?[\d\s()-]{8,24}$/)
  .refine((v) => toInternational(v) !== undefined, 'not a phone number');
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
    message: 'give an email, or an organization code and username',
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
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(OrganizationsService) private readonly orgs: OrganizationsService,
    @Inject(AccountService) private readonly accounts: AccountService,
    @Inject(ContactEmailService) private readonly contactEmail: ContactEmailService,
    @Inject(ContactPhoneService) private readonly contactPhone: ContactPhoneService,
    @Inject(ContactStateService) private readonly contactState: ContactStateService,
    @Inject(ContactChangesService) private readonly contactChanges: ContactChangesService,
    @Inject(SharedCache) private readonly cache: SharedCache,
    @Inject(SecretBox) private readonly box: SecretBox,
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
    const account = (body.email ?? `${body.school}/${body.username}`).toLowerCase();
    const ip = ipKey(req.ip);
    const idKey = `${ip}|${account}`;
    const limits = [this.limits.loginIp.check(ip), this.limits.loginIdentity.check(idKey)];
    if (limits.some((l) => !l.allowed)) {
      throw new AppError('RATE_LIMITED', undefined, Math.max(...limits.map((l) => l.retryAfterS)));
    }
    const r = await this.auth
      .login(body, { ip: req.ip, userAgent: req.headers['user-agent'] })
      .catch(async (e: unknown) => {
        // Only a wrong answer is held (and only on a hot network). Asking for the one-time code,
        // or any other step, is not a failure.
        if (e instanceof AppError && e.code === 'AUTH_INVALID_CREDENTIALS')
          await this.security.delayFailure(req.ip);
        throw e;
      });
    this.limits.loginIdentity.reset(idKey);
    this.setCookie(reply, r.token);
    return {
      user: { id: r.user.id, displayName: r.user.displayName },
      active: r.active,
      memberships: r.memberships,
    };
  }

  /** Asked by the web server when a signed-in person is not yet on their organization's address. */
  @SessionOnly()
  @Post('handoff')
  @HttpCode(200)
  handoff(@Auth() auth: AuthContext) {
    const school = auth.institutionSlug;
    if (!school) throw new AppError('RESOURCE_NOT_FOUND');
    const claim = { sid: auth.sessionId, school, exp: Date.now() + HANDOFF_MS };
    return { school, ticket: this.box.encrypt(Buffer.from(JSON.stringify(claim)), HANDOFF_AAD) };
  }

  /** The organization's address trades the ticket for its own session cookie. Works once. */
  @Public()
  @Post('handoff/redeem')
  @HttpCode(204)
  async redeemHandoff(
    @Body() raw: unknown,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { ticket, school } = redeemBody.parse(raw);
    let claim: { sid: string; school: string; exp: number } | null = null;
    try {
      claim = JSON.parse(this.box.decrypt(ticket, HANDOFF_AAD).toString());
    } catch {
      claim = null;
    }
    const token =
      claim && claim.school === school && claim.exp > Date.now()
        ? await this.sessions.move(claim.sid, req.ip, req.headers['user-agent'])
        : null;
    if (!token) throw new AppError('AUTH_INVALID_CREDENTIALS');
    this.setCookie(reply, token);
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
  @AllowWhileEmailUnverified()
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

  /** The signed-in person's own account page: who they are, their roles and recent sign-ins. */
  @SessionOnly()
  @Get('account')
  async account(@Auth() auth: AuthContext) {
    const [user] = (
      await this.db.global((tx) =>
        tx.execute<{ email: string | null; name: string; created_at: string }>(
          sql`select email, display_name as name, created_at::text from users where id = ${auth.userId}`,
        ),
      )
    ).rows;
    const org =
      auth.institutionId && auth.membershipId
        ? await this.db.withTenant(
            // login_identifiers, membership_roles and audit_log are read for this member only.
            { tenantId: auth.institutionId, actorUserId: auth.userId, campus: ALL_CAMPUSES },
            async (tx) => {
              const username = (
                await tx.execute<{ username: string }>(
                  sql`select username from login_identifiers where user_id = ${auth.userId} limit 1`,
                )
              ).rows[0]?.username;
              const roles = (
                await tx.execute<{ key: string; name: string; campus: string | null }>(sql`
                  select r.key, r.name, c.name as campus from membership_roles mr
                  join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                  left join campuses c on c.id = mr.campus_id
                  where mr.membership_id = ${auth.membershipId} order by r.name, c.name`)
              ).rows;
              const since = (
                await tx.execute<{ created_at: string }>(
                  sql`select created_at::text from memberships where id = ${auth.membershipId}`,
                )
              ).rows[0]?.created_at;
              const signIns = (
                await tx.execute<{ at: string }>(sql`
                  select at::text from audit_log where actor_user_id = ${auth.userId}
                    and action = 'auth.session_started' order by at desc limit 5`)
              ).rows.map((r) => r.at);
              return { username: username ?? null, roles, memberSince: since ?? null, signIns };
            },
          )
        : { username: null, roles: [], memberSince: null, signIns: [] };
    return {
      displayName: user?.name ?? '',
      /** Whether this person edits their own name and sign-in email. */
      canEdit: mayEditAccount(auth.roles),
      email: user?.email ?? null,
      createdAt: user?.created_at ?? null,
      ...org,
    };
  }

  @SessionOnly()
  @AllowWhilePasswordChangeRequired()
  @AllowWhileEmailUnverified()
  @Get('me')
  async me(@Auth() auth: AuthContext) {
    // Everything below that is not about this request's session is cached (it was 4 database round
    // trips per call, and the web app calls /auth/me twice per page): see NAMES_TTL_MS, ME_TTL_MS.
    const inst = auth.institutionId;
    const [{ name, institution }, school, memberships] = await Promise.all([
      // Display details for the app bar. Cosmetic, so a rename shows within NAMES_TTL_MS.
      this.cache.getOrLoad(
        inst ? institutionScope(inst) : `u:${auth.userId}`,
        `me-names:${auth.userId}:${inst ?? ''}`,
        async () => ({
          name: (
            await this.db.global((tx) =>
              tx.execute<{ name: string }>(
                sql`select display_name as name from users where id = ${auth.userId}`,
              ),
            )
          ).rows[0]?.name,
          institution: inst
            ? (
                await this.db.withTenant(
                  // institution_settings is org-only
                  { tenantId: inst, actorUserId: auth.userId, campus: ALL_CAMPUSES },
                  (tx) =>
                    tx.execute<{
                      name: string;
                      brand_color: string | null;
                      has_logo: boolean;
                      branding_pending: boolean;
                      brand_version: string;
                    }>(sql`
                  select coalesce(s.display_name, i.legal_name) as name, s.brand_color,
                    (s.logo is not null) as has_logo,
                    coalesce(s.branding_pending, false) as branding_pending,
                    coalesce((extract(epoch from s.updated_at) * 1000)::bigint, 0)::text as brand_version
                  from institutions i left join institution_settings s on true
                  where i.id = ${inst}`),
                )
              ).rows[0]
            : undefined,
        }),
        { ttlMs: NAMES_TTL_MS },
      ),
      inst
        ? this.cache.getOrLoad(
            institutionScope(inst),
            `me-school:${auth.userId}`,
            async () => ({
              // What the school's plan includes, so screens hide what the API would refuse (PlanGuard).
              plan: await this.billing.planOf(inst, auth.userId),
              // The organization above this institute.
              organization: await this.orgs.summary(inst, auth.userId),
            }),
            { ttlMs: ME_TTL_MS },
          )
        : null,
      // The institutes this person can switch to. Never cached: it follows every membership and
      // institute status change, and removing a school from the switcher must not wait.
      this.orgs.memberships(auth.userId),
    ]);
    return {
      displayName: name ?? '',
      institutionName: institution?.name ?? null,
      // The school's own colour and logo (GET /v1/branding/:code/logo), shown in the app bar.
      brandColor: /^#[0-9a-f]{6}$/i.test(institution?.brand_color ?? '')
        ? (institution?.brand_color ?? null)
        : null,
      hasLogo: institution?.has_logo ?? false,
      // Changes whenever the settings (and so the logo) change: the web app puts it on the logo's
      // address so a new logo shows at once instead of after the browser's 5-minute cache.
      brandVersion: Number(institution?.brand_version ?? 0),
      // Only the people who can set it are held on the Branding screen; everyone else uses the
      // portal as usual. The web app asks for two-step sign-in first (lib/first-run.ts).
      mustSetBranding:
        (institution?.branding_pending ?? false) && auth.permissions.has('settings:manage'),
      userId: auth.userId,
      institutionId: auth.institutionId ?? null,
      institutionSlug: auth.institutionSlug ?? null,
      permissions: [...auth.permissions].sort(),
      mfaRequired: auth.mfaRequired,
      mfaVerified: auth.mfaVerified,
      mustChangePassword: auth.mustChangePassword,
      mustVerifyEmail: auth.mustVerifyEmail,
      // "Do this later" is still on offer / the date by which it must be done (spec §2.3).
      canDeferEmail: auth.emailDueAt === null,
      // The same step can be done with a WhatsApp number.
      whatsappCodes: this.contactPhone.available,
      emailDueAt: auth.emailDueAt?.toISOString() ?? null,
      roles: auth.roles,
      campus: auth.campuses.find((c) => c.id === auth.campusId) ?? null,
      campuses: auth.campuses,
      orgLevel: auth.orgLevel,
      canOrgLevel: auth.canOrgLevel,
      plan: school?.plan ?? null,
      organization: school?.organization ?? null,
      institutes: memberships.map((m) => ({ id: m.institutionId, slug: m.slug, name: m.name })),
    };
  }

  @SessionOnly()
  @AllowWhilePasswordChangeRequired()
  @AllowWhileEmailUnverified()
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

  /** What the first sign-in step shows: the values, which the office typed, which are confirmed. */
  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Get('contact')
  async contact(@Auth() auth: AuthContext) {
    const [state, requested] = await Promise.all([
      this.contactState.get(auth),
      this.contactChanges.pendingOf(auth),
    ]);
    return { ...state, requested };
  }

  /** "What the school typed is wrong": goes to the Super Admin. */
  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-change')
  @HttpCode(204)
  async askContactChange(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = z
      .discriminatedUnion('field', [
        z.object({ field: z.literal('email'), value: contactEmail }),
        z.object({ field: z.literal('phone'), value: contactPhone }),
      ])
      .parse(raw);
    const limit = this.limits.mfaConfirm.check(`cc:${auth.userId}`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    await this.contactChanges.request(auth, b.field, b.value);
  }

  @SessionOnly()
  @Patch('account')
  @HttpCode(204)
  async renameAccount(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const { displayName } = z.object({ displayName: z.string().trim().min(2).max(100) }).parse(raw);
    await this.accounts.rename(auth, displayName);
  }

  @SessionOnly()
  @Post('account/email/send')
  @HttpCode(200)
  sendAccountEmailCode(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = z.object({ email: contactEmail, password: z.string().min(1).max(256) }).parse(raw);
    const limit = this.limits.mfaConfirm.check(`pw:${auth.userId}`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    return this.accounts.sendEmailCode(auth, b.email, b.password);
  }

  @SessionOnly()
  @Post('account/email/confirm')
  @HttpCode(204)
  async confirmAccountEmail(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        email: contactEmail,
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/),
      })
      .parse(raw);
    const limit = this.limits.mfaConfirm.check(`ce:${auth.userId}`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    await this.accounts.confirmEmail(auth, b.email, b.code);
  }

  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-email/send')
  @HttpCode(200)
  sendContactCode(@Auth() auth: AuthContext, @Body() raw: unknown) {
    // The number typed beside it is only checked for shape here, so a typo costs no code.
    const { email } = z.object({ email: contactEmail, phone: contactPhone.optional() }).parse(raw);
    // Apart from the number's wait: the two codes are asked for one straight after the other.
    const limit = this.limits.contactCode.check(`${auth.userId}:email`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    return this.contactEmail.send(auth, email);
  }

  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-email/later')
  @HttpCode(200)
  contactEmailLater(@Auth() auth: AuthContext) {
    return this.contactEmail.later(auth.userId);
  }

  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-email/confirm')
  @HttpCode(204)
  async confirmContactEmail(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        email: contactEmail,
        phone: contactPhone.optional(),
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/),
      })
      .parse(raw);
    const limit = this.limits.mfaConfirm.check(`ce:${auth.userId}`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    await this.contactEmail.confirm(auth, b.email, b.code, b.phone && toInternational(b.phone));
    this.limits.mfaConfirm.reset(`ce:${auth.userId}`);
  }

  // The other half of the first sign-in step. The wrong-code limiter is shared with the email
  // endpoints, so switching between them buys no extra tries.
  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-phone/send')
  @HttpCode(200)
  sendPhoneCode(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const { phone } = z.object({ phone: contactPhone }).parse(raw);
    const limit = this.limits.contactCode.check(`${auth.userId}:phone`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    return this.contactPhone.send(auth, phone);
  }

  @SessionOnly()
  @AllowWhileEmailUnverified()
  @Post('contact-phone/confirm')
  @HttpCode(204)
  async confirmContactPhone(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        phone: contactPhone,
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/),
      })
      .parse(raw);
    const limit = this.limits.mfaConfirm.check(`ce:${auth.userId}`);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    await this.contactPhone.confirm(auth, b.phone, b.code);
    this.limits.mfaConfirm.reset(`ce:${auth.userId}`);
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
