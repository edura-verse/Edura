import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Env } from '../../platform/config/env.js';
import { ENV } from '../../platform/config/tokens.js';
import { ALL_CAMPUSES, Db } from '../../platform/db/db.js';
import { users } from '../identity/infrastructure/schema.js';
import { memberships } from '../tenancy/infrastructure/schema.js';
import { type Coder, type CodeScope, coder } from './privacy.js';

/**
 * Person codes for MCP answers. Nothing is stored: a code is recomputed from the connection,
 * institute, day and the person, so turning one back means recomputing it for the institute's
 * members. The mapping never leaves Edura.
 */
@Injectable()
export class Pseudonyms {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  coder(scope: CodeScope): Coder {
    return coder(this.env.APP_ENCRYPTION_KEY, scope);
  }

  /** The members behind these codes (unknown codes are left out). */
  async resolve(
    scope: CodeScope,
    actorUserId: string,
    codes: string[],
  ): Promise<Map<string, { userId: string; name: string }>> {
    const want = new Set(codes);
    const found = new Map<string, { userId: string; name: string }>();
    if (!want.size) return found;
    const code = this.coder(scope);
    // ponytail: one HMAC per member per call; fine for thousands of members, cache if it ever is not.
    const people = await this.db.withTenant(
      { tenantId: scope.institutionId, actorUserId, campus: ALL_CAMPUSES },
      (tx) =>
        tx
          .select({ userId: users.id, name: users.displayName })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(eq(memberships.institutionId, scope.institutionId)),
    );
    for (const p of people)
      for (const c of [code('id', p.userId), code('name', p.name)])
        if (want.has(c) && !found.has(c)) found.set(c, p);
    return found;
  }
}
