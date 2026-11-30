import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { hashToken } from '../src/modules/identity/application/sessions.service.js';
import { sessions } from '../src/modules/identity/infrastructure/schema.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// Security audit F16 (session-rotation-resets-absolute-expiry): /auth/switch and /auth/scope used to
// issue a fresh 24 h session, so a held cookie could be kept alive forever without a password.
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(() => h?.close());

const P = { actor: 'test', action: 'test.session_age', reason: 'fixture' };
const row = async (cookie: string) =>
  (
    await h.db.withPlatform(P, (tx) =>
      tx
        .select()
        .from(sessions)
        .where(eq(sessions.tokenHash, hashToken(cookie.slice(cookie.indexOf('=') + 1)))),
    )
  )[0];
// As if signed in 23 h ago: one hour of absolute life left.
const age = (cookie: string) =>
  h.db.withPlatform(P, (tx) =>
    tx
      .update(sessions)
      .set({ absoluteExpiresAt: sql`now() + interval '1 hour'` })
      .where(eq(sessions.tokenHash, hashToken(cookie.slice(cookie.indexOf('=') + 1)))),
  );
const next = (r: { cookies: { name: string; value: string }[] }) =>
  `edura_session=${r.cookies.find((x) => x.name === 'edura_session')?.value}`;

it('switching institution or campus keeps the original absolute expiry', async () => {
  const { cookie } = await h.login({ email: h.A.ownerEmail, password: PASSWORD });
  await age(cookie);
  const cap = (await row(cookie))?.absoluteExpiresAt.getTime() as number;

  const sw = await h.call('POST', '/auth/switch', cookie, { institutionId: h.A.institutionId });
  expect(sw.statusCode).toBe(200);
  const afterSwitch = next(sw);
  expect((await row(afterSwitch))?.absoluteExpiresAt.getTime()).toBe(cap);

  const me = (await h.call('GET', '/auth/me', afterSwitch)).json() as {
    campus: { id: string } | null;
  };
  const sc = await h.call('POST', '/auth/scope', afterSwitch, {
    campusId: me.campus?.id ?? h.A.campusId,
  });
  expect(sc.statusCode).toBe(200);
  expect((await row(next(sc)))?.absoluteExpiresAt.getTime()).toBe(cap);
  expect((await h.call('GET', '/auth/me', next(sc))).statusCode).toBe(200);

  // A real sign-in still starts a fresh 24 h window.
  const fresh = await h.login({ email: h.A.ownerEmail, password: PASSWORD });
  expect((await row(fresh.cookie))?.absoluteExpiresAt.getTime()).toBeGreaterThan(
    Date.now() + 23 * 3.6e6,
  );
}, 120_000);
