import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';

/**
 * Owner rule: at most 3 codes per hour and 7 per rolling 24 hours, counted per destination (the
 * email address or phone a code goes to, whatever the purpose) AND per account. Per destination
 * stops "SMS pumping" (someone making us pay to text one number); per account stops one person
 * cycling through many addresses.
 */
export const OTP_LIMITS = { perHour: 3, perDay: 7 } as const;
const TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;

export interface OtpRequest {
  /** What the code is for, e.g. 'verify_phone'. Codes only verify for the purpose they were issued for. */
  purpose: string;
  /** Email address or phone number; normalised before hashing. */
  destination: string;
  /** The account the code is for, when known. */
  userId?: string;
}

/** Emails ignore case; phones ignore spaces, dashes and brackets. */
const normalise = (destination: string): string => {
  const d = destination.trim().toLowerCase();
  return d.includes('@') ? d : d.replace(/[\s\-()]/g, '');
};

/**
 * Issues and checks one-time codes. Only HMACs reach the database (see the otp_codes table).
 * Delivery (email/SMS) is the caller's job and is not built yet: no provider has been chosen.
 */
@Injectable()
export class OtpService {
  private readonly key: Buffer;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(SecretBox) box: SecretBox,
  ) {
    this.key = box.derive('otp-v1');
  }

  private mac(...parts: string[]): string {
    return createHmac('sha256', this.key).update(parts.join('\0')).digest('hex');
  }

  /**
   * Counts the send against the quota and returns a fresh 6-digit code for the sender to deliver.
   * Over quota: throws RATE_LIMITED with the seconds until the next code is allowed. A new code
   * replaces any unused one for the same destination and purpose.
   */
  async issue(req: OtpRequest): Promise<{ code: string; expiresInS: number }> {
    const subject = this.mac('to', normalise(req.destination));
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const userId = req.userId ?? null;

    const wait = await this.db.global(async (tx) => {
      // Serialise sends per destination and per account so parallel requests cannot overshoot.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`otp:${subject}`}, 0))`);
      if (userId) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`otp:${userId}`}, 0))`,
        );
      }
      // Seconds until the hour/day window frees a slot, per key; null = under the limit.
      const [q] = (
        await tx.execute<{ wait_s: number | null }>(sql`
          with recent as (
            select subject_hash, user_id, created_at from otp_codes
            where created_at > now() - interval '24 hours'
              and (subject_hash = ${subject} or (${userId}::uuid is not null and user_id = ${userId}::uuid))
          ), per_key as (
            select
              count(*) filter (where created_at > now() - interval '1 hour') as hour_n,
              min(created_at) filter (where created_at > now() - interval '1 hour') as hour_first,
              count(*) as day_n,
              min(created_at) as day_first
            from recent where subject_hash = ${subject}
            union all
            select
              count(*) filter (where created_at > now() - interval '1 hour'),
              min(created_at) filter (where created_at > now() - interval '1 hour'),
              count(*),
              min(created_at)
            from recent where ${userId}::uuid is not null and user_id = ${userId}::uuid
          )
          select ceil(extract(epoch from max(greatest(
            case when hour_n >= ${OTP_LIMITS.perHour} then hour_first + interval '1 hour' - now() end,
            case when day_n >= ${OTP_LIMITS.perDay} then day_first + interval '24 hours' - now() end
          ))))::int as wait_s
          from per_key`)
      ).rows;
      if (q?.wait_s != null) return Math.max(1, q.wait_s);

      await tx.execute(sql`
        update otp_codes set consumed_at = now()
        where subject_hash = ${subject} and purpose = ${req.purpose} and consumed_at is null`);
      await tx.execute(sql`
        insert into otp_codes (purpose, subject_hash, user_id, code_hash, expires_at)
        values (${req.purpose}, ${subject}, ${userId}::uuid, ${this.mac('code', subject, req.purpose, code)},
                now() + make_interval(mins => ${TTL_MINUTES}))`);
      // The send log is only needed for the 24-hour window.
      await tx.execute(sql`
        delete from otp_codes where subject_hash = ${subject} and created_at < now() - interval '24 hours'`);
      return null;
    });
    if (wait !== null) throw new AppError('RATE_LIMITED', undefined, wait);
    return { code, expiresInS: TTL_MINUTES * 60 };
  }

  /** True once for the newest unexpired code; 5 wrong tries burn it. */
  async verify(req: Omit<OtpRequest, 'userId'>, code: string): Promise<boolean> {
    const subject = this.mac('to', normalise(req.destination));
    const given = Buffer.from(this.mac('code', subject, req.purpose, code.trim()), 'hex');
    return this.db.global(async (tx) => {
      const [row] = (
        await tx.execute<{ id: string; code_hash: string; attempts: number }>(sql`
          update otp_codes set attempts = attempts + 1
          where id = (
            select id from otp_codes
            where subject_hash = ${subject} and purpose = ${req.purpose}
              and consumed_at is null and expires_at > now()
            order by created_at desc limit 1
            for update
          )
          returning id, code_hash, attempts`)
      ).rows;
      if (!row || row.attempts > MAX_ATTEMPTS) return false;
      if (!timingSafeEqual(given, Buffer.from(row.code_hash, 'hex'))) return false;
      await tx.execute(sql`update otp_codes set consumed_at = now() where id = ${row.id}`);
      return true;
    });
  }
}
