import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  type MembershipSummary,
  TenancyService,
} from '../../tenancy/application/tenancy.service.js';
import { credentials, users } from '../infrastructure/schema.js';
import { MfaService } from './mfa.service.js';
import { dummyHash, verifyPassword } from './password.js';
import { SessionService } from './sessions.service.js';

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MfaService) private readonly mfa: MfaService,
  ) {}

  async login(
    input: {
      email: string;
      password: string;
      institutionSlug?: string;
      code?: string;
      recoveryCode?: string;
    },
    meta: ClientMeta,
  ) {
    const email = input.email.trim().toLowerCase();
    const [row] = await this.db.global((tx) =>
      tx
        .select({ user: users, hash: credentials.passwordHash })
        .from(users)
        .leftJoin(credentials, eq(credentials.userId, users.id))
        .where(eq(users.email, email)),
    );
    // Always verify something, so timing does not reveal whether the account exists.
    const ok = await verifyPassword(row?.hash ?? (await dummyHash()), input.password);
    if (!row || !row.hash || !ok || row.user.status !== 'active') {
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }

    // Enrolled users must present a TOTP or recovery code; wrong codes look like wrong passwords.
    let mfaVerifiedAt: Date | undefined;
    if (await this.mfa.hasFactor(row.user.id)) {
      if (!input.code && !input.recoveryCode) throw new AppError('AUTH_MFA_CODE_REQUIRED');
      if (!(await this.mfa.verifyLogin(row.user.id, input))) {
        throw new AppError('AUTH_INVALID_CREDENTIALS');
      }
      mfaVerifiedAt = new Date();
    }

    const memberships = await this.tenancy.listActiveMemberships(row.user.id);
    let chosen: MembershipSummary | undefined;
    if (input.institutionSlug) {
      chosen = memberships.find((m) => m.slug === input.institutionSlug);
      if (!chosen) throw new AppError('TENANT_NOT_A_MEMBER');
    } else if (memberships.length === 1) {
      chosen = memberships[0];
    }

    const session = await this.sessions.create({
      userId: row.user.id,
      institutionId: chosen?.institutionId,
      membershipId: chosen?.membershipId,
      mfaVerifiedAt,
      ...meta,
    });
    if (chosen) await this.auditLogin(chosen.institutionId, row.user.id);
    return { ...session, user: row.user, memberships, active: chosen };
  }

  /** Picks the active institution from the user's own verified memberships; rotates the session. */
  async switchInstitution(
    auth: { userId: string; sessionId: string; mfaVerified: boolean },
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
      ...meta,
    });
    await this.sessions.revoke(auth.sessionId, 'switched_institution');
    await this.auditLogin(chosen.institutionId, auth.userId);
    return { ...session, active: chosen, memberships };
  }

  /** After MFA enrolment: issue a fresh verified session, revoke the old one and all others. */
  async rotateAfterMfa(
    auth: { userId: string; sessionId: string; institutionId?: string; membershipId?: string },
    meta: ClientMeta,
  ) {
    const session = await this.sessions.create({
      userId: auth.userId,
      institutionId: auth.institutionId,
      membershipId: auth.membershipId,
      mfaVerifiedAt: new Date(),
      ...meta,
    });
    await this.sessions.revokeAllForUser(auth.userId, 'mfa_enrolled', session.sessionId);
    return session;
  }

  private auditLogin(institutionId: string, userId: string) {
    return this.db.withTenant({ tenantId: institutionId, actorUserId: userId }, (tx) =>
      recordAudit(tx, { institutionId, actorUserId: userId, action: 'auth.session_started' }),
    );
  }
}
