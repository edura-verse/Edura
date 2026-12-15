import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { canaryTokens, securityEvents, securityState } from '../src/platform/security/schema.js';
import { newDb } from './fixtures.js';

const db = newDb();
afterAll(() => db.close());

it('the runtime role can use all three security tables', async () => {
  await db.global(async (tx) => {
    await tx.insert(securityState).values({ key: 'ip:schema-test', score: 3 });
    await tx
      .update(securityState)
      .set({ strikes: 2 })
      .where(eq(securityState.key, 'ip:schema-test'));
    const [row] = await tx
      .select()
      .from(securityState)
      .where(eq(securityState.key, 'ip:schema-test'));
    expect(row?.strikes).toBe(2);
    expect(row?.cooldownUntil).toBeNull();
    await tx.delete(securityState).where(eq(securityState.key, 'ip:schema-test'));

    await tx.insert(securityEvents).values({ kind: 'test', key: 'ip:schema-test', meta: { a: 1 } });
    await tx.delete(securityEvents).where(eq(securityEvents.key, 'ip:schema-test'));

    await tx
      .insert(canaryTokens)
      .values({ tokenHash: 'h-schema-test', kind: 'mcp', issuedTo: 'ip:x' });
    await tx.delete(canaryTokens).where(eq(canaryTokens.tokenHash, 'h-schema-test'));
  });
});
