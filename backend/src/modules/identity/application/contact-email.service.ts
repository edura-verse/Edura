import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { EMAIL } from '../../../platform/config/tokens.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import type { EmailPort } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { users } from '../infrastructure/schema.js';
import { OtpService, CONTACT_EMAIL_PURPOSE as PURPOSE } from './otp.service.js';

/** How long "Do this later" puts the confirmation off (owner 2026-12-25). */
const GRACE_DAYS = 7;

/**
 * The email a student or parent confirms at first sign-in (spec 2026-12-15 §2.3). A contact address,
 * not a sign-in email: not unique, so a family can share one.
 */
@Injectable()
export class ContactEmailService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(EMAIL) private readonly email: EmailPort | null,
  ) {}

  async send(userId: string, address: string): Promise<{ expiresInS: number }> {
    if (!this.email) throw new AppError('EMAIL_NOT_CONFIGURED');
    const { id, code, expiresInS } = await this.otp.issue({
      purpose: PURPOSE,
      destination: address,
      userId,
    });
    try {
      await this.email.send({
        to: address,
        subject: 'Your Edura code',
        text: `Your Edura code is ${code}. It works for ${expiresInS / 60} minutes.\n\nIf you did not ask for it, you can ignore this email.`,
      });
    } catch {
      await this.otp.sendFailed(id);
      throw new AppError('EMAIL_NOT_SENT');
    }
    return { expiresInS };
  }

  /**
   * "Do this later": once per account. A second ask while the days are running changes nothing;
   * after them the email has to be confirmed.
   */
  async later(userId: string): Promise<{ dueAt: string }> {
    const dueAt = await this.db.global(async (tx) => {
      await tx
        .update(users)
        .set({ contactEmailDueAt: sql`now() + make_interval(days => ${GRACE_DAYS})` })
        .where(and(eq(users.id, userId), isNull(users.contactEmailDueAt)));
      const [row] = await tx
        .select({ dueAt: users.contactEmailDueAt })
        .from(users)
        .where(eq(users.id, userId));
      return row?.dueAt;
    });
    if (!dueAt || dueAt <= new Date()) throw new AppError('AUTH_EMAIL_VERIFICATION_REQUIRED');
    return { dueAt: dueAt.toISOString() };
  }

  async confirm(auth: { userId: string; institutionId?: string }, address: string, code: string) {
    const request = { purpose: PURPOSE, destination: address, userId: auth.userId };
    if (!(await this.otp.verify(request, code))) throw new AppError('AUTH_EMAIL_CODE_INCORRECT');
    await this.db.global((tx) =>
      tx
        .update(users)
        .set({ contactEmail: address, contactEmailVerifiedAt: new Date() })
        .where(eq(users.id, auth.userId)),
    );
    const institutionId = auth.institutionId;
    if (institutionId)
      await this.db.withTenant(
        { tenantId: institutionId, actorUserId: auth.userId, campus: ALL_CAMPUSES },
        (tx) =>
          recordAudit(tx, {
            institutionId,
            actorUserId: auth.userId,
            action: 'identity.contact_email_confirmed',
            entityType: 'user',
            entityId: auth.userId,
          }),
      );
  }
}
