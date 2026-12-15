import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { Db } from '../db/db.js';
import { trustedDevices } from './schema.js';

export const DEVICE_COOKIE = 'edura_device';
export const DEVICE_MAX_AGE_S = 400 * 24 * 60 * 60;
/** A person who signs in from more places than this loses the least recently used one. */
const MAX_PER_USER = 20;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Trusted devices (security spec, Layer 2). After a FULL sign-in the browser or app is handed a random
 * `edura_device` cookie; only its hash is kept, per person. Trust is decided at sign-in alone, against
 * this table: a trusted device with the right password skips an account cooldown (never a lock).
 */
@Injectable()
export class TrustedDevices {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** The hash of a presented cookie, or undefined when it cannot be one of ours (32 random bytes, base64url). */
  hash(token: string | undefined): string | undefined {
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? hashOf(token) : undefined;
  }

  async isTrusted(userId: string, deviceHash: string | undefined): Promise<boolean> {
    if (!deviceHash) return false;
    const [row] = await this.db.global((tx) =>
      tx
        .select({ h: trustedDevices.deviceHash })
        .from(trustedDevices)
        .where(and(eq(trustedDevices.userId, userId), eq(trustedDevices.deviceHash, deviceHash))),
    );
    return Boolean(row);
  }

  /**
   * Call after a full successful sign-in. Keeps the cookie this person already has, else mints one.
   * `first` is true for a person's very first device, which is not worth an audit entry.
   */
  remember(
    userId: string,
    presented: string | undefined,
  ): Promise<{ token: string; isNew: boolean; first: boolean }> {
    const known = this.hash(presented);
    return this.db.global(async (tx) => {
      if (known && presented) {
        const touched = await tx
          .update(trustedDevices)
          .set({ lastSeen: new Date() })
          .where(and(eq(trustedDevices.userId, userId), eq(trustedDevices.deviceHash, known)))
          .returning({ h: trustedDevices.deviceHash });
        if (touched.length) return { token: presented, isNew: false, first: false };
      }
      const mine = await tx
        .select({ h: trustedDevices.deviceHash })
        .from(trustedDevices)
        .where(eq(trustedDevices.userId, userId))
        .orderBy(asc(trustedDevices.lastSeen));
      for (const old of mine.slice(0, Math.max(0, mine.length - (MAX_PER_USER - 1)))) {
        await tx
          .delete(trustedDevices)
          .where(and(eq(trustedDevices.userId, userId), eq(trustedDevices.deviceHash, old.h)));
      }
      // A browser or phone shared by a family: the cookie is another person's trusted device, so
      // it becomes this person's too instead of being replaced (which would cost the other their
      // trust). A cookie nobody trusts any more (forgotten by a reset) is replaced.
      // ponytail: a scan on device_hash (the key is user first); add an index if the table grows.
      const shared =
        known &&
        presented &&
        (
          await tx
            .select({ h: trustedDevices.deviceHash })
            .from(trustedDevices)
            .where(eq(trustedDevices.deviceHash, known))
            .limit(1)
        ).length > 0;
      const token = shared ? (presented as string) : randomBytes(32).toString('base64url');
      await tx
        .insert(trustedDevices)
        .values({ userId, deviceHash: hashOf(token) })
        .onConflictDoNothing();
      return { token, isNew: true, first: mine.length === 0 };
    });
  }

  /** Forgets every trusted device of a person: an administrator's password reset starts them afresh. */
  forgetAll(userId: string): Promise<void> {
    return this.db.global(async (tx) => {
      await tx.delete(trustedDevices).where(eq(trustedDevices.userId, userId));
    });
  }
}
