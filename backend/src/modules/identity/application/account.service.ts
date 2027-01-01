import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { EMAIL } from '../../../platform/config/tokens.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import type { EmailPort } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { users } from '../infrastructure/schema.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp.service.js';

const PURPOSE = 'account_email';
/** Who has nobody above them to ask: they edit their own name and sign-in email. */
const SELF_EDIT = new Set(['owner', 'institute_admin', 'administrator']);
export const mayEditAccount = (roles: string[]) => roles.some((r) => SELF_EDIT.has(r));

interface Who {
  userId: string;
  institutionId?: string;
  roles: string[];
}

/** My Account: the Super Admin and administrators correcting their own name and email (QA round 2, issue 14). */
@Injectable()
export class AccountService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(EMAIL) private readonly email: EmailPort | null,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private assertMayEdit(who: Who) {
    if (!mayEditAccount(who.roles)) throw new AppError('AUTHZ_PERMISSION_DENIED');
  }

  private async audit(who: Who, action: string) {
    const institutionId = who.institutionId;
    if (!institutionId) return;
    await this.db.withTenant(
      { tenantId: institutionId, actorUserId: who.userId, campus: ALL_CAMPUSES },
      (tx) =>
        recordAudit(tx, {
          institutionId,
          actorUserId: who.userId,
          action,
          entityType: 'user',
          entityId: who.userId,
        }),
    );
  }

  async rename(who: Who, name: string) {
    this.assertMayEdit(who);
    await this.db.global((tx) =>
      tx.update(users).set({ displayName: name }).where(eq(users.id, who.userId)),
    );
    await this.audit(who, 'identity.name_changed');
  }

  private async assertFree(userId: string, address: string) {
    const [taken] = await this.db.global((tx) =>
      tx.select({ id: users.id }).from(users).where(eq(users.email, address)),
    );
    if (taken && taken.id !== userId) throw new AppError('PEOPLE_EMAIL_IN_USE');
  }

  /**
   * The sign-in email changes in two steps: the password (so a borrowed screen is not enough), then
   * a code sent to the new address (so a typo cannot lock the account out).
   */
  async sendEmailCode(who: Who, address: string, password: string) {
    this.assertMayEdit(who);
    if (!this.email) throw new AppError('EMAIL_NOT_CONFIGURED');
    await this.auth.checkPassword(who.userId, password);
    await this.assertFree(who.userId, address);
    const { id, code, expiresInS } = await this.otp.issue({
      purpose: PURPOSE,
      destination: address,
      userId: who.userId,
    });
    try {
      await this.email.send({
        to: address,
        subject: 'Your Edura code',
        text: `Your Edura code is ${code}. It works for ${expiresInS / 60} minutes and makes this your sign-in email.\n\nIf you did not ask for it, you can ignore this email.`,
      });
    } catch {
      await this.otp.sendFailed(id);
      throw new AppError('EMAIL_NOT_SENT');
    }
    return { expiresInS };
  }

  async confirmEmail(who: Who, address: string, code: string) {
    this.assertMayEdit(who);
    const request = { purpose: PURPOSE, destination: address, userId: who.userId };
    if (!(await this.otp.verify(request, code))) throw new AppError('AUTH_EMAIL_CODE_INCORRECT');
    await this.assertFree(who.userId, address);
    const [before] = await this.db.global((tx) =>
      tx.select({ email: users.email }).from(users).where(eq(users.id, who.userId)),
    );
    await this.db.global((tx) =>
      tx
        .update(users)
        .set({ email: address, contactEmail: address, contactEmailVerifiedAt: new Date() })
        .where(eq(users.id, who.userId)),
    );
    await this.audit(who, 'identity.email_changed');
    // Told at the old address, so a change its owner did not make is noticed.
    if (before?.email && before.email !== address)
      await this.email
        ?.send({
          to: before.email,
          subject: 'Your Edura sign-in email was changed',
          text: `The sign-in email of your Edura account is now ${address}. If you did not do this, ask for a password reset and tell your organization at once.`,
        })
        .catch(() => undefined);
  }
}
