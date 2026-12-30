import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { AuthContext } from '../../../platform/authz/access.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { SecurityService } from '../../../platform/security/security.service.js';
import { loginIdentifiers } from '../../people/infrastructure/schema.js';
import {
  type MembershipSummary,
  TenancyService,
} from '../../tenancy/application/tenancy.service.js';
import { institutions } from '../../tenancy/infrastructure/schema.js';
import { credentials, users } from '../infrastructure/schema.js';
import { canUseOrgLevel } from './campus-level.js';
import { MfaService } from './mfa.service.js';
import { assertPasswordPolicy, dummyHash, hashPassword, verifyPassword } from './password.js';
import { SessionService } from './sessions.service.js';
import { doorAllows, type SignInDoor } from './sign-in-door.js';

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  /** Key of the temporary-password hash (spec 2026-12-15 §3). */
  private readonly tempKey: Buffer;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(SecretBox) box: SecretBox,
  ) {
    this.tempKey = box.derive('temp-password:v1');
  }

  /** Finds the account for an email login, or for a (school code, username) student login. */
  private async findAccount(input: { email?: string; school?: string; username?: string }) {
    const select = (userId?: string, email?: string) =>
      this.db.global(async (tx) => {
        const [row] = await tx
          .select({
            user: users,
            hash: credentials.passwordHash,
            mustChange: credentials.mustChangePassword,
          })
          .from(users)
          .leftJoin(credentials, eq(credentials.userId, users.id))
          .where(userId ? eq(users.id, userId) : eq(users.email, email as string));
        return row;
      });
    if (input.email) return { row: await select(undefined, input.email.trim().toLowerCase()) };

    const [inst] = await this.db.global((tx) =>
      tx
        .select({ id: institutions.id })
        .from(institutions)
        .where(
          and(
            eq(institutions.slug, (input.school ?? '').toLowerCase()),
            eq(institutions.status, 'active'),
          ),
        ),
    );
    if (!inst) return { row: undefined };
    const [ident] = await this.db.withTenant(
      { tenantId: inst.id, campus: ALL_CAMPUSES },
      (
        tx, // login_identifiers is org-only
      ) =>
        tx
          .select({ userId: loginIdentifiers.userId })
          .from(loginIdentifiers)
          .where(eq(loginIdentifiers.username, (input.username ?? '').toLowerCase())),
    );
    return { row: ident ? await select(ident.userId) : undefined, institutionId: inst.id };
  }

  async login(
    input: {
      email?: string;
      school?: string;
      username?: string;
      password: string;
      institutionSlug?: string;
      code?: string;
      recoveryCode?: string;
      door?: SignInDoor;
    },
    meta: ClientMeta,
  ) {
    const { row, institutionId } = await this.findAccount(input);
    // Always verify something, so timing does not reveal whether the account exists.
    const ok = await verifyPassword(row?.hash ?? (await dummyHash()), input.password, {
      key: this.tempKey,
      mustChange: row?.mustChange ?? false,
    });
    if (!ok) {
      // A wrong guess heats the network, and the account too when there is a password to guess.
      this.security.loginFailed(
        meta.ip ?? '',
        row?.hash ? row.user.id : null,
        row?.hash ? 'password' : 'unknown',
      );
    }
    if (!row?.hash || !ok || row.user.status !== 'active') {
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }
    // A cooldown (or lock) is silent: even the right password gets the wrong-password answer, and
    // adds nothing, so a correct guess cannot be told apart and the wait cannot be stretched by it.
    // Verified first on purpose, so the timing stays the same.
    if (this.security.accountBlocked(row.user.id)) throw new AppError('AUTH_INVALID_CREDENTIALS');

    let memberships = await this.tenancy.listActiveMemberships(row.user.id);
    // The door the person picked must match who they are. This runs only after the password was
    // right, so it tells nobody anything they did not already prove they know.
    if (input.door && memberships.length) {
      const door = input.door;
      const fits = await Promise.all(
        memberships.map(async (m) =>
          doorAllows(
            door,
            await this.tenancy.roleKeys(m.institutionId, row.user.id, m.membershipId),
          ),
        ),
      );
      memberships = memberships.filter((_, i) => fits[i]);
      if (!memberships.length) throw new AppError('AUTH_WRONG_SIGN_IN_DOOR');
    }
    // No active membership (e.g. a student or guardian still pending payment): indistinguishable
    // from a wrong password, so the pending state is not leaked.
    if (!memberships.length) throw new AppError('AUTH_INVALID_CREDENTIALS');
    let chosen: MembershipSummary | undefined;
    if (institutionId) {
      chosen = memberships.find((m) => m.institutionId === institutionId);
      if (!chosen) throw new AppError('AUTH_INVALID_CREDENTIALS');
    } else if (input.institutionSlug) {
      chosen = memberships.find((m) => m.slug === input.institutionSlug);
      if (!chosen) throw new AppError('TENANT_NOT_A_MEMBER');
    } else if (memberships.length === 1) {
      chosen = memberships[0];
    }

    // Enrolled users must present a TOTP or recovery code; wrong codes look like wrong passwords.
    // Asked for last, so a wrong password, door or school never shows the code prompt.
    let mfaVerifiedAt: Date | undefined;
    if (await this.mfa.hasFactor(row.user.id)) {
      if (!input.code && !input.recoveryCode) throw new AppError('AUTH_MFA_CODE_REQUIRED');
      if (!(await this.mfa.verifyLogin(row.user.id, input))) {
        this.security.loginFailed(meta.ip ?? '', row.user.id, 'mfa');
        throw new AppError('AUTH_INVALID_CREDENTIALS');
      }
      mfaVerifiedAt = new Date();
    }

    const session = await this.sessions.create({
      userId: row.user.id,
      institutionId: chosen?.institutionId,
      membershipId: chosen?.membershipId,
      mfaVerifiedAt,
      ...meta,
    });
    this.security.loginSucceeded(row.user.id);
    if (chosen) await this.auditLogin(chosen.institutionId, row.user.id);
    return { ...session, user: row.user, memberships, active: chosen };
  }

  /** Replaces a temporary or old password; all other sessions are revoked and this one is rotated. */
  /** The signed-in person proving it is them before something sensitive. */
  async checkPassword(userId: string, password: string): Promise<void> {
    const [cred] = await this.db.global((tx) =>
      tx
        .select({ hash: credentials.passwordHash, mustChange: credentials.mustChangePassword })
        .from(credentials)
        .where(eq(credentials.userId, userId)),
    );
    if (
      !cred ||
      !(await verifyPassword(cred.hash, password, {
        key: this.tempKey,
        mustChange: cred.mustChange,
      }))
    )
      throw new AppError('AUTH_CURRENT_PASSWORD_INCORRECT');
  }

  async changePassword(
    auth: {
      userId: string;
      institutionId?: string;
      membershipId?: string;
      mfaVerified: boolean;
      campusId?: string | null;
    },
    current: string,
    next: string,
    meta: ClientMeta,
  ) {
    const [cred] = await this.db.global((tx) =>
      tx
        .select({ hash: credentials.passwordHash, mustChange: credentials.mustChangePassword })
        .from(credentials)
        .where(eq(credentials.userId, auth.userId)),
    );
    if (
      !cred ||
      !(await verifyPassword(cred.hash, current, {
        key: this.tempKey,
        mustChange: cred.mustChange,
      }))
    ) {
      throw new AppError('AUTH_CURRENT_PASSWORD_INCORRECT');
    }
    assertPasswordPolicy(next);
    const passwordHash = await hashPassword(next);
    await this.db.global((tx) =>
      tx
        .update(credentials)
        .set({ passwordHash, mustChangePassword: false, passwordChangedAt: new Date() })
        .where(eq(credentials.userId, auth.userId)),
    );
    const session = await this.sessions.create({
      userId: auth.userId,
      institutionId: auth.institutionId,
      membershipId: auth.membershipId,
      activeCampusId: auth.campusId ?? null,
      mfaVerifiedAt: auth.mfaVerified ? new Date() : undefined,
      ...meta,
    });
    await this.sessions.revokeAllForUser(auth.userId, 'password_changed', session.sessionId);
    return session;
  }

  /** Picks the active institution from the user's own verified memberships; rotates the session. */
  async switchInstitution(
    auth: { userId: string; sessionId: string; mfaVerified: boolean; absoluteExpiresAt?: Date },
    institutionId: string,
    meta: ClientMeta,
  ) {
    const memberships = await this.tenancy.listActiveMemberships(auth.userId);
    const chosen = memberships.find((m) => m.institutionId === institutionId);
    if (!chosen) throw new AppError('TENANT_NOT_A_MEMBER');
    const session = await this.sessions.create({
      userId: auth.userId,
      institutionId: chosen.institutionId,
      membershipId: chosen.membershipId,
      mfaVerifiedAt: auth.mfaVerified ? new Date() : undefined,
      absoluteExpiresAt: auth.absoluteExpiresAt,
      ...meta,
    });
    await this.sessions.revoke(auth.sessionId, 'switched_institution');
    await this.auditLogin(chosen.institutionId, auth.userId);
    return { ...session, active: chosen, memberships };
  }

  /** After MFA enrolment: issue a fresh verified session, revoke the old one and all others. */
  async rotateAfterMfa(
    auth: {
      userId: string;
      sessionId: string;
      institutionId?: string;
      membershipId?: string;
      campusId?: string | null;
    },
    meta: ClientMeta,
  ) {
    const session = await this.sessions.create({
      userId: auth.userId,
      institutionId: auth.institutionId,
      membershipId: auth.membershipId,
      activeCampusId: auth.campusId ?? null,
      mfaVerifiedAt: new Date(),
      ...meta,
    });
    await this.sessions.revokeAllForUser(auth.userId, 'mfa_enrolled', session.sessionId);
    return session;
  }

  /** Spec §4.2: choose a campus (or organization level); validated here, session rotated. */
  async switchCampus(auth: AuthContext, campusId: string | null, meta: ClientMeta) {
    if (!auth.institutionId || !auth.membershipId) throw new AppError('TENANT_NOT_SELECTED');
    const access = await this.tenancy.campusAccess(
      auth.institutionId,
      auth.userId,
      auth.membershipId,
    );
    const allowed =
      campusId === null ? canUseOrgLevel(access) : access.campuses.some((c) => c.id === campusId);
    if (!allowed) throw new AppError('CAMPUS_NOT_ALLOWED');
    const session = await this.sessions.create({
      userId: auth.userId,
      institutionId: auth.institutionId,
      membershipId: auth.membershipId,
      activeCampusId: campusId,
      mfaVerifiedAt: auth.mfaVerified ? new Date() : undefined,
      absoluteExpiresAt: auth.absoluteExpiresAt,
      ...meta,
    });
    await this.sessions.revoke(auth.sessionId, 'switched_campus');
    return session;
  }

  private auditLogin(institutionId: string, userId: string) {
    return this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES }, // audit_log is org-only
      (tx) =>
        recordAudit(tx, { institutionId, actorUserId: userId, action: 'auth.session_started' }),
    );
  }
}
