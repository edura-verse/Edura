import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// SessionService.resolve does the session check, membership check and touch in ONE transaction.
// These pin that nothing got cached along the way: each change applies on the very next request.
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
});
afterAll(() => h?.close());

const me = (cookie: string) => h.call('GET', '/auth/me', cookie);
const setMembership = (id: string, status: 'active' | 'pending_payment') =>
  h.db.withPlatform({ actor: 'test', action: 'test.status', reason: 'fixture' }, (tx) =>
    tx.update(memberships).set({ status }).where(eq(memberships.id, id)),
  );

it('signs in, then sees the institution through the membership RLS', async () => {
  const res = await me(h.adminA);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ userId: h.A.ownerUserId, institutionId: h.A.institutionId });
});

it('refuses an unknown token', async () => {
  expect((await me('edura_session=not-a-real-token')).statusCode).toBe(401);
});

it('a membership taken out of active applies on the next request', async () => {
  const { cookie } = await h.login({ email: h.B.ownerEmail, password: PASSWORD });
  expect((await me(cookie)).statusCode).toBe(200);
  await setMembership(h.B.ownerMembershipId, 'pending_payment');
  try {
    expect((await me(cookie)).statusCode).toBe(401);
  } finally {
    await setMembership(h.B.ownerMembershipId, 'active');
  }
  expect((await me(cookie)).statusCode).toBe(200);
});

it('sign-out applies on the next request', async () => {
  const { cookie } = await h.login({ email: h.A.ownerEmail, password: PASSWORD });
  expect((await me(cookie)).statusCode).toBe(200);
  expect((await h.call('POST', '/auth/logout', cookie)).statusCode).toBe(204);
  expect((await me(cookie)).statusCode).toBe(401);
});
