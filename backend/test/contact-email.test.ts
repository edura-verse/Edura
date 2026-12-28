import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OtpService } from '../src/modules/identity/application/otp.service.js';
import { EMAIL } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const sent: { to: string; text: string }[] = [];
let failNext = false;
const codeFor = (to: string) =>
  /\d{6}/.exec(sent.filter((m) => m.to === to).at(-1)?.text ?? '')?.[0] ?? '';
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

beforeAll(async () => {
  h = await harness({
    CONTACT_EMAIL_GATE: 'on',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  const port = h.app.get<EmailPort>(EMAIL);
  port.send = async (m) => {
    if (failNext) {
      failNext = false;
      throw new Error('Resend answered 500');
    }
    sent.push(m);
  };
}, 240_000);
afterAll(async () => {
  await h.close();
});

const cooldownOver = () => {
  const limiter = h.app.get(RateLimits).contactCode;
  (limiter as unknown as { hits: Map<string, unknown> }).hits.clear();
};
/** Asks for a code with the 30-second wait already over (instead of sleeping). */
const sendNow = (cookie: string, email: string) => {
  cooldownOver();
  return h.call('POST', '/auth/contact-email/send', cookie, { email });
};
const confirm = (cookie: string, email: string, code: string) =>
  h.call('POST', '/auth/contact-email/confirm', cookie, { email, code });

/** A student who has changed the temporary password: the email step is next. */
async function student() {
  const s = await h.student(h.adminA);
  return {
    ...s,
    cookie: await h.signIn({ school: h.A.slug, username: s.username }, s.tempPassword),
  };
}

describe('students and parents confirm an email at first sign-in', () => {
  it('refuses everything else until a code sent to the address is confirmed', async () => {
    const s = await student();
    const me = (await h.call('GET', '/auth/me', s.cookie)).json();
    expect(me.mustVerifyEmail).toBe(true);
    const blocked = await h.call('GET', '/communications/notifications', s.cookie);
    expect([blocked.statusCode, blocked.json().code]).toEqual([
      403,
      'AUTH_EMAIL_VERIFICATION_REQUIRED',
    ]);

    const to = `family-${uniq()}@example.test`;
    const send = await h.call('POST', '/auth/contact-email/send', s.cookie, { email: to });
    expect(send.statusCode).toBe(200);
    expect(send.json().expiresInS).toBe(600);
    const code = codeFor(to);
    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await h.call('POST', '/auth/contact-email/confirm', s.cookie, {
      email: to,
      code: wrong,
    });
    expect([bad.statusCode, bad.json().code]).toEqual([400, 'AUTH_EMAIL_CODE_INCORRECT']);
    const good = await h.call('POST', '/auth/contact-email/confirm', s.cookie, { email: to, code });
    expect(good.statusCode).toBe(204);

    expect((await h.call('GET', '/communications/notifications', s.cookie)).statusCode).toBe(200);
    expect((await h.call('GET', '/auth/me', s.cookie)).json().mustVerifyEmail).toBe(false);
  });

  it('lets a family share one address, even one that is a staff sign-in email', async () => {
    const shared = h.A.ownerEmail; // a staff sign-in email: contact emails are not unique
    for (const s of [await student(), await student()]) {
      await sendNow(s.cookie, shared);
      const ok = await h.call('POST', '/auth/contact-email/confirm', s.cookie, {
        email: shared,
        code: codeFor(shared),
      });
      expect(ok.statusCode).toBe(204);
    }
  });

  it('comes after the temporary password, and never applies to the Super Admin', async () => {
    const s = await h.student(h.adminA);
    const first = await h.login({
      school: h.A.slug,
      username: s.username,
      password: s.tempPassword,
    });
    const early = await h.call('POST', '/auth/contact-email/send', first.cookie, {
      email: 'x@example.test',
    });
    expect(early.json().code).toBe('AUTH_PASSWORD_CHANGE_REQUIRED');
    expect((await h.call('GET', '/communications/notifications', h.adminA)).statusCode).toBe(200);
  });

  it('waits 30 seconds between codes for one account, and says when email cannot be sent', async () => {
    const s = await student();
    const to = `limit-${uniq()}@example.test`;
    for (let i = 0; i < 3; i++) expect((await sendNow(s.cookie, to)).statusCode).toBe(200);
    const soon = await h.call('POST', '/auth/contact-email/send', s.cookie, { email: to });
    expect([soon.statusCode, soon.json().code]).toEqual([429, 'RATE_LIMITED']);
    expect(Number(soon.headers['retry-after'])).toBeLessThanOrEqual(30);
    // The account cap: 3 codes an hour, whichever address.
    const fourth = await sendNow(s.cookie, `other-${uniq()}@example.test`);
    expect([fourth.statusCode, fourth.json().code]).toEqual([429, 'RATE_LIMITED']);

    const t = await student();
    failNext = true;
    const down = await h.call('POST', '/auth/contact-email/send', t.cookie, {
      email: `down-${uniq()}@example.test`,
    });
    expect([down.statusCode, down.json().code]).toEqual([503, 'EMAIL_NOT_SENT']);
    expect((await h.call('POST', '/auth/logout', t.cookie)).statusCode).toBeLessThan(300);
  });

  it('lets a whole family use one address at once, each with their own code', async () => {
    const to = `home-${uniq()}@example.test`;
    const family: { cookie: string; code: string }[] = [];
    // Five people in the same hour, none confirming until all have asked.
    for (let i = 0; i < 5; i++) {
      const s = await student();
      expect((await sendNow(s.cookie, to)).statusCode).toBe(200);
      family.push({ cookie: s.cookie, code: codeFor(to) });
    }
    const [first, second] = family as [(typeof family)[0], (typeof family)[0]];
    if (first.code !== second.code)
      expect((await confirm(first.cookie, to, second.code)).statusCode).toBe(400);
    for (const m of family) expect((await confirm(m.cookie, to, m.code)).statusCode).toBe(204);
  });

  it('keeps public sign-up codes out of a family address allowance', async () => {
    const to = `shared-${uniq()}@example.test`;
    const otp = h.app.get(OtpService);
    for (let i = 0; i < 3; i++) await otp.issue({ purpose: 'signup_email', destination: to });
    await expect(otp.issue({ purpose: 'signup_email', destination: to })).rejects.toThrow();
    const s = await student();
    expect((await sendNow(s.cookie, to)).statusCode).toBe(200);
  });

  it('can be put off once, for 7 days', async () => {
    const s = await student();
    const me = async () => (await h.call('GET', '/auth/me', s.cookie)).json();
    expect(await me()).toMatchObject({ mustVerifyEmail: true, canDeferEmail: true });

    const later = await h.call('POST', '/auth/contact-email/later', s.cookie);
    expect(later.statusCode).toBe(200);
    const { dueAt } = later.json() as { dueAt: string };
    const days = (Date.parse(dueAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7.01);
    expect(await me()).toMatchObject({
      mustVerifyEmail: false,
      canDeferEmail: false,
      emailDueAt: dueAt,
    });
    expect((await h.call('GET', '/communications/notifications', s.cookie)).statusCode).toBe(200);
    // Asking again does not move the date.
    const again = await h.call('POST', '/auth/contact-email/later', s.cookie);
    expect(again.json()).toEqual({ dueAt });

    const { userId } = await me();
    await h.db.global((tx) =>
      tx.execute(sql`update users set contact_email_due_at = now() - interval '1 minute'
        where id = ${userId}`),
    );
    expect(await me()).toMatchObject({ mustVerifyEmail: true, canDeferEmail: false });
    const late = await h.call('POST', '/auth/contact-email/later', s.cookie);
    expect([late.statusCode, late.json().code]).toEqual([403, 'AUTH_EMAIL_VERIFICATION_REQUIRED']);
    const blocked = await h.call('GET', '/communications/notifications', s.cookie);
    expect(blocked.json().code).toBe('AUTH_EMAIL_VERIFICATION_REQUIRED');

    // Confirming ends it.
    const to = `late-${uniq()}@example.test`;
    await sendNow(s.cookie, to);
    expect((await confirm(s.cookie, to, codeFor(to))).statusCode).toBe(204);
    expect(await me()).toMatchObject({ mustVerifyEmail: false, emailDueAt: null });
  });

  it('holds staff at the address their school typed, with no number needed here', async () => {
    const t = await h.teacher(h.adminA);
    const blocked = await h.call('GET', '/communications/notifications', t.cookie);
    expect(blocked.json().code).toBe('AUTH_EMAIL_VERIFICATION_REQUIRED');
    expect((await h.call('GET', '/auth/contact', t.cookie)).json()).toEqual({
      email: { value: t.email, locked: true, verified: false },
      phone: { value: null, locked: false, verified: false },
      whatsappCodes: false,
      requested: { email: null, phone: null },
    });
    await sendNow(t.cookie, t.email);
    expect((await confirm(t.cookie, t.email, codeFor(t.email))).statusCode).toBe(204);
    // This server has no WhatsApp sender, so nothing else is asked of them.
    expect((await h.call('GET', '/communications/notifications', t.cookie)).statusCode).toBe(200);
  });

  it('saves the number typed beside the email, unchecked, on the record', async () => {
    const s = await student();
    const phoneOf = async () => {
      const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
        userId: string;
        phone: string | null;
      }[];
      return rows.find((r) => r.userId === s.userId)?.phone;
    };
    const confirmWith = async (phone: string) => {
      const email = `p-${uniq()}@example.test`;
      await sendNow(s.cookie, email);
      return h.call('POST', '/auth/contact-email/confirm', s.cookie, {
        email,
        phone,
        code: codeFor(email),
      });
    };
    expect((await confirmWith('0300 1111111')).statusCode).toBe(204);
    expect(await phoneOf()).toBe('+923001111111');
    // A second one changes nothing, and the first is still theirs to change, not the school's.
    expect((await confirmWith('0300 2222222')).statusCode).toBe(204);
    expect(await phoneOf()).toBe('+923001111111');
    expect((await h.call('GET', '/auth/contact', s.cookie)).json().phone).toEqual({
      value: '+923001111111',
      locked: false,
      verified: false,
    });
  });

  it('cannot be put off before the temporary password is changed', async () => {
    const s = await h.student(h.adminA);
    const first = await h.login({
      school: h.A.slug,
      username: s.username,
      password: s.tempPassword,
    });
    const early = await h.call('POST', '/auth/contact-email/later', first.cookie);
    expect(early.json().code).toBe('AUTH_PASSWORD_CHANGE_REQUIRED');
  });
});
