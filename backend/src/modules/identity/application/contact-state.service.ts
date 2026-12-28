import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { WHATSAPP_CODES } from '../../../platform/config/tokens.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import type { WhatsAppCodePort } from '../../../platform/whatsapp/codes.js';
import { toInternational } from '../../communications/domain/phone.js';
import { ContactRecordsService } from '../../people/application/contact-records.service.js';
import { users } from '../infrastructure/schema.js';

export interface ContactValue {
  value: string | null;
  /** The office put it there: only the Super Admin can change it. */
  locked: boolean;
  /** A code reached it. */
  verified: boolean;
}

export interface ContactState {
  email: ContactValue;
  /** `value` as +923001234567. */
  phone: ContactValue;
  /** Whether this server can check a number at all (a WhatsApp sender is set up). */
  whatsappCodes: boolean;
}

const plus = (raw: string | null): string | null => {
  const digits = toInternational(raw);
  return digits ? `+${digits}` : null;
};

/**
 * The email and number a signed-in person has to confirm, and which of them the office typed.
 *
 * Email: the sign-in address when there is one, else the contact address. It is the office's when it
 * is the sign-in address, or a contact address nobody has confirmed (only the office writes those).
 * Phone: the person's own confirmed number, else the one on their record. The record's number is
 * the office's when it is not one the person typed themselves.
 */
@Injectable()
export class ContactStateService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(ContactRecordsService) private readonly records: ContactRecordsService,
    @Inject(WHATSAPP_CODES) private readonly whatsapp: WhatsAppCodePort | null,
  ) {}

  async get(auth: { userId: string; institutionId?: string }): Promise<ContactState> {
    const [u] = await this.db.global((tx) =>
      tx
        .select({
          email: users.email,
          contactEmail: users.contactEmail,
          emailVerifiedAt: users.contactEmailVerifiedAt,
          phone: users.contactPhone,
          phoneVerifiedAt: users.contactPhoneVerifiedAt,
        })
        .from(users)
        .where(eq(users.id, auth.userId)),
    );
    if (!u) throw new AppError('RESOURCE_NOT_FOUND');
    const own = plus(u.phone && `+${this.box.openPii(u.phone, 'account', auth.userId)}`);
    const record = auth.institutionId
      ? plus(await this.records.recordPhone(auth.userId, auth.institutionId))
      : null;
    const emailVerified = u.emailVerifiedAt !== null;
    const phoneVerified = u.phoneVerifiedAt !== null;
    const officePhone = !phoneVerified && record !== null && record !== own;
    return {
      email: {
        value: u.email ?? u.contactEmail,
        locked: u.email !== null || (u.contactEmail !== null && !emailVerified),
        verified: emailVerified,
      },
      phone: {
        value: phoneVerified ? own : (record ?? own),
        locked: officePhone,
        verified: phoneVerified,
      },
      whatsappCodes: this.whatsapp !== null,
    };
  }

  /**
   * What a new Super Admin gave while registering: the email if a code reached it, and the number,
   * marked confirmed only if one did.
   */
  async keepFromSignup(
    userId: string,
    given: { email?: string; phone?: string; phoneChecked: boolean },
  ): Promise<void> {
    if (!given.email && !given.phone) return;
    const now = new Date();
    await this.db.global((tx) =>
      tx
        .update(users)
        .set({
          ...(given.email ? { contactEmail: given.email, contactEmailVerifiedAt: now } : {}),
          ...(given.phone
            ? {
                contactPhone: this.box.sealPii(given.phone, 'account', userId),
                contactPhoneVerifiedAt: given.phoneChecked ? now : null,
              }
            : {}),
        })
        .where(eq(users.id, userId)),
    );
  }

  /** Refuses a code to (or for) anything but the value the office typed. */
  async assertAllowed(
    auth: { userId: string; institutionId?: string },
    kind: 'email' | 'phone',
    value: string,
  ): Promise<void> {
    const state = (await this.get(auth))[kind];
    const own = kind === 'email' ? state.value?.toLowerCase() : state.value;
    if (state.locked && own !== value) throw new AppError('AUTH_CONTACT_LOCKED');
  }
}
