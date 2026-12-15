import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../src/modules/identity/application/sessions.service.js';
import { stepAt, totpAt } from '../src/modules/identity/application/totp.js';
import { harness } from './harness.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function unbase32(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '')) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

type H = Awaited<ReturnType<typeof harness>>;
const me = async (h: H, cookie: string) => {
  const r = await h.call('GET', '/auth/me', cookie);
  return { status: r.statusCode, mfaRequired: r.statusCode === 200 ? r.json().mfaRequired : null };
};

describe('two-step verification by role, from the enforcement date', () => {
  let h: H;
  let ownerBefore: Awaited<ReturnType<typeof me>>;
  /** Owner A after turning on an authenticator: a verified session, so permission routes work. */
  let owner: string;
  beforeAll(async () => {
    h = await harness({ MFA_STAFF_ENFORCED_FROM: '2020-01-01' });
    ownerBefore = await me(h, h.adminA);
    const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', h.adminA));
    const confirm = await h.call('POST', '/auth/mfa/confirm', h.adminA, {
      code: totpAt(unbase32(secret), stepAt(Date.now())),
    });
    owner = `edura_session=${confirm.cookies.find((c) => c.name === 'edura_session')?.value}`;
  }, 120_000);
  afterAll(() => h?.close());

  it('Owners and teachers need it; students and guardians do not', async () => {
    expect(ownerBefore.mfaRequired).toBe(true);
    expect((await h.call('GET', '/members', owner)).statusCode).toBe(200);
    const t = await h.teacher(owner);
    expect((await me(h, t.cookie)).mfaRequired).toBe(true);
    // an unverified teacher is refused on every permission route, the set-up routes stay open
    expect((await h.call('GET', '/members', t.cookie)).json().code).toBe(
      'AUTH_MFA_VERIFICATION_REQUIRED',
    );
    expect((await h.call('POST', '/auth/mfa/setup', t.cookie)).statusCode).toBe(200);

    const k = await h.student(owner);
    const kid = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    expect((await me(h, kid)).mfaRequired).toBe(false);
    const parent = await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string);
    expect((await me(h, parent)).mfaRequired).toBe(false);
  }, 120_000);

  it('a student who also holds a custom role needs it', async () => {
    const k = await h.student(owner);
    const kid = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    expect((await me(h, kid)).mfaRequired).toBe(false);
    const role = await h.ok<{ id: string }>(
      h.call('POST', '/roles', owner, { name: 'Quiz helper', permissions: [] }),
      201,
    );
    await h.ok(h.call('POST', `/members/${k.userId}/roles`, owner, { roleId: role.id }), 204);
    expect((await me(h, kid)).mfaRequired).toBe(true);
  }, 120_000);

  describe('shorter sessions for people who need it', () => {
    const age = (cookie: string, set: ReturnType<typeof sql>) =>
      h.db.withPlatform({ actor: 'test', action: 'test.age', reason: 'age session' }, (tx) =>
        tx.execute(
          sql`update sessions set ${set} where token_hash = ${hashToken(cookie.split('=')[1] as string)}`,
        ),
      );
    const reason = async (cookie: string) =>
      (
        await h.db.withPlatform({ actor: 'test', action: 'test.read', reason: 'reason' }, (tx) =>
          tx.execute<{ revoked_reason: string | null }>(
            sql`select revoked_reason from sessions where token_hash = ${hashToken(cookie.split('=')[1] as string)}`,
          ),
        )
      ).rows[0]?.revoked_reason;

    it('an hour without use ends a teacher session, not a student one', async () => {
      const t = await h.teacher(owner);
      const k = await h.student(owner);
      const kid = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
      await age(t.cookie, sql`last_seen_at = now() - interval '61 minutes'`);
      await age(kid, sql`last_seen_at = now() - interval '61 minutes'`);
      expect((await me(h, t.cookie)).status).toBe(401);
      expect(await reason(t.cookie)).toBe('mfa_role_idle');
      expect((await me(h, kid)).status).toBe(200);
    }, 120_000);

    it('twelve hours after sign-in a teacher signs in again, a student does not', async () => {
      const t = await h.teacher(owner);
      const k = await h.student(owner);
      const kid = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
      // signed in 13 hours ago: the 24-hour session has 11 hours left
      await age(t.cookie, sql`absolute_expires_at = now() + interval '11 hours'`);
      await age(kid, sql`absolute_expires_at = now() + interval '11 hours'`);
      expect((await me(h, t.cookie)).status).toBe(401);
      expect(await reason(t.cookie)).toBe('mfa_role_max_age');
      expect((await me(h, kid)).status).toBe(200);
    }, 120_000);
  });
});

describe('before the enforcement date', () => {
  let h: H;
  beforeAll(async () => {
    h = await harness({ MFA_STAFF_ENFORCED_FROM: '2999-01-01' });
  }, 120_000);
  afterAll(() => h?.close());

  it('only the old rule applies (the test fixture relaxes the Owner role)', async () => {
    expect((await me(h, h.adminA)).mfaRequired).toBe(false);
    const t = await h.teacher(h.adminA);
    expect((await me(h, t.cookie)).mfaRequired).toBe(false);
    expect((await h.call('GET', '/members', t.cookie)).json().code).not.toBe(
      'AUTH_MFA_VERIFICATION_REQUIRED',
    );
  }, 120_000);
});
