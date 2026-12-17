import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { EMAIL } from '../../../platform/config/tokens.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import type { EmailPort } from '../../../platform/email/email.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { users } from '../infrastructure/schema.js';
import { OtpService } from './otp.service.js';

const PURPOSE = 'verify_contact_email';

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
    const { code, expiresInS } = await this.otp.issue({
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
      throw new AppError('EMAIL_NOT_SENT');
    }
    return { expiresInS };
  }

  async confirm(auth: { userId: string; institutionId?: string }, address: string, code: string) {
    if (!(await this.otp.verify({ purpose: PURPOSE, destination: address }, code)))
      throw new AppError('AUTH_EMAIL_CODE_INCORRECT');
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
