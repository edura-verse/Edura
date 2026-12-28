import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { WHATSAPP_CODES } from '../../../platform/config/tokens.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { NotOnWhatsAppError, type WhatsAppCodePort } from '../../../platform/whatsapp/codes.js';
import { toInternational } from '../../communications/domain/phone.js';
import { ContactRecordsService } from '../../people/application/contact-records.service.js';
import { users } from '../infrastructure/schema.js';
import { ContactStateService } from './contact-state.service.js';
import { OtpService, CONTACT_PHONE_PURPOSE as PURPOSE } from './otp.service.js';

/** The number in the one form it is limited, checked and stored in (0300… = +92 300…). */
function canonical(raw: string): string {
  const phone = toInternational(raw);
  if (!phone) throw new AppError('VALIDATION_FAILED');
  return phone;
}

/**
 * The WhatsApp number everyone but the Super Admin confirms at first sign-in, beside their email.
 * Not unique: a family can share one.
 */
@Injectable()
export class ContactPhoneService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(WHATSAPP_CODES) private readonly whatsapp: WhatsAppCodePort | null,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(ContactRecordsService) private readonly records: ContactRecordsService,
    @Inject(ContactStateService) private readonly state: ContactStateService,
  ) {}

  /** Whether this server offers the option at all. */
  get available(): boolean {
    return this.whatsapp !== null;
  }

  async send(
    auth: { userId: string; institutionId?: string },
    raw: string,
  ): Promise<{ expiresInS: number; phone: string }> {
    const { userId } = auth;
    if (!this.whatsapp) throw new AppError('WHATSAPP_NOT_CONFIGURED');
    const phone = canonical(raw);
    await this.state.assertAllowed(auth, 'phone', `+${phone}`);
    const { id, code, expiresInS } = await this.otp.issue({
      purpose: PURPOSE,
      destination: phone,
      userId,
    });
    try {
      await this.whatsapp.send({ to: phone, code, minutes: expiresInS / 60 });
    } catch (e) {
      // A number with no WhatsApp keeps counting, so numbers cannot be tried one after another.
      if (e instanceof NotOnWhatsAppError) throw new AppError('WHATSAPP_NUMBER_NOT_FOUND');
      await this.otp.sendFailed(id);
      throw new AppError('WHATSAPP_NOT_SENT');
    }
    return { expiresInS, phone };
  }

  async confirm(auth: { userId: string; institutionId?: string }, raw: string, code: string) {
    const phone = canonical(raw);
    await this.state.assertAllowed(auth, 'phone', `+${phone}`);
    const request = { purpose: PURPOSE, destination: phone, userId: auth.userId };
    if (!(await this.otp.verify(request, code))) throw new AppError('AUTH_PHONE_CODE_INCORRECT');
    // Records first: if this fails the step stays open and a new code does it all again.
    await this.records.savePhone(auth.userId, phone, true);
    await this.db.global((tx) =>
      tx
        .update(users)
        // Encrypted like every other phone number; an account spans institutes, so it is bound to
        // the person only.
        .set({
          contactPhone: this.box.sealPii(phone, 'account', auth.userId),
          contactPhoneVerifiedAt: new Date(),
        })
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
            action: 'identity.contact_phone_confirmed',
            entityType: 'user',
            entityId: auth.userId,
          }),
      );
  }
}
