import { createHash, randomBytes } from 'node:crypto';
import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { AuthContext } from '../../../platform/authz/access.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db } from '../../../platform/db/db.js';
import { mfaFactors, recoveryCodes, users } from '../infrastructure/schema.js';
import { SessionService } from './sessions.service.js';
import { base32, newSecret, otpauthUri, verifyTotp } from './totp.js';

const RECOVERY_CODE_COUNT = 10;

// ponytail: unsalted SHA-256 over 50-bit random codes; add a server-side pepper if the DB threat model needs it.
const hashCode = (code: string): string =>
  createHash('sha256')
    .update(code.toUpperCase().replaceAll(/[^A-Z2-7]/g, ''))
    .digest('hex');

const newRecoveryCode = (): string => {
  const c = base32(randomBytes(7)).slice(0, 10);
  return `${c.slice(0, 5)}-${c.slice(5)}`;
};

@Injectable()
export class MfaService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(SecretBox) private readonly box: SecretBox,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async hasFactor(userId: string): Promise<boolean> {
    const [f] = await this.db.global((tx) =>
      tx
        .select({ c: mfaFactors.confirmedAt })
        .from(mfaFactors)
        .where(eq(mfaFactors.userId, userId)),
    );
    return Boolean(f?.c);
  }

  /** Starts (or restarts, if never confirmed) enrolment. The secret is shown once. */
  async setup(userId: string): Promise<{ secret: string; otpauthUri: string }> {
    if (await this.hasFactor(userId)) throw new ConflictException('mfa_already_enabled');
    const [u] = await this.db.global((tx) =>
      tx
        .select({ email: users.email, name: users.displayName })
        .from(users)
        .where(eq(users.id, userId)),
    );
    const secret = newSecret();
    const secretEnc = this.box.encrypt(secret);
    await this.db.global((tx) =>
      tx
        .insert(mfaFactors)
        .values({ userId, secretEnc })
        .onConflictDoUpdate({ target: mfaFactors.userId, set: { secretEnc, lastUsedStep: -1 } }),
    );
    return {
      secret: base32(secret),
      otpauthUri: otpauthUri(secret, u?.email ?? u?.name ?? userId),
    };
  }

  /** Confirms enrolment with a first valid code; returns one-time recovery codes. */
  async confirm(auth: AuthContext, code: string): Promise<string[]> {
    const [f] = await this.db.global((tx) =>
      tx.select().from(mfaFactors).where(eq(mfaFactors.userId, auth.userId)),
    );
    if (!f || f.confirmedAt) throw new ConflictException('mfa_not_started');
    const step = verifyTotp(this.box.decrypt(f.secretEnc), code, Date.now(), f.lastUsedStep);
    if (step === null) throw new UnauthorizedException('invalid_code');
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await this.db.global(async (tx) => {
      await tx
        .update(mfaFactors)
        .set({ confirmedAt: new Date(), lastUsedStep: step })
        .where(eq(mfaFactors.userId, auth.userId));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.userId));
      await tx
        .insert(recoveryCodes)
        .values(codes.map((c) => ({ userId: auth.userId, codeHash: hashCode(c) })));
    });
    await this.sessions.markMfaVerified(auth.sessionId);
    if (auth.institutionId) {
      await this.db.withTenant({ tenantId: auth.institutionId, actorUserId: auth.userId }, (tx) =>
        recordAudit(tx, {
          institutionId: auth.institutionId as string,
          actorUserId: auth.userId,
          action: 'auth.mfa_enabled',
        }),
      );
    }
    return codes;
  }

  /** Consumes a TOTP code (replay-safe, atomic) or a single-use recovery code. */
  async verifyLogin(
    userId: string,
    input: { code?: string; recoveryCode?: string },
  ): Promise<boolean> {
    if (input.code) {
      const [f] = await this.db.global((tx) =>
        tx.select().from(mfaFactors).where(eq(mfaFactors.userId, userId)),
      );
      if (!f?.confirmedAt) return false;
      const step = verifyTotp(
        this.box.decrypt(f.secretEnc),
        input.code,
        Date.now(),
        f.lastUsedStep,
      );
      if (step === null) return false;
      // Atomic: two concurrent logins with the same code cannot both advance the step.
      const claimed = await this.db.global((tx) =>
        tx
          .update(mfaFactors)
          .set({ lastUsedStep: step })
          .where(and(eq(mfaFactors.userId, userId), lt(mfaFactors.lastUsedStep, step)))
          .returning({ u: mfaFactors.userId }),
      );
      return claimed.length === 1;
    }
    if (input.recoveryCode) {
      const used = await this.db.global((tx) =>
        tx
          .update(recoveryCodes)
          .set({ usedAt: sql`now()` })
          .where(
            and(
              eq(recoveryCodes.userId, userId),
              eq(recoveryCodes.codeHash, hashCode(input.recoveryCode as string)),
              isNull(recoveryCodes.usedAt),
            ),
          )
          .returning({ id: recoveryCodes.id }),
      );
      return used.length === 1;
    }
    return false;
  }
}
