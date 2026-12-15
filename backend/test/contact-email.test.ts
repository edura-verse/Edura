import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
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
      await h.call('POST', '/auth/contact-email/send', s.cookie, { email: shared });
      const ok = await h.call('POST', '/auth/contact-email/confirm', s.cookie, {
        email: shared,
        code: codeFor(shared),
      });
      expect(ok.statusCode).toBe(204);
    }
  });

  it('comes after the temporary password, and never applies to staff', async () => {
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

  it('allows 3 codes an hour per address, and says so when email cannot be sent', async () => {
    const s = await student();
    const to = `limit-${uniq()}@example.test`;
    for (let i = 0; i < 3; i++)
      expect(
        (await h.call('POST', '/auth/contact-email/send', s.cookie, { email: to })).statusCode,
      ).toBe(200);
    const fourth = await h.call('POST', '/auth/contact-email/send', s.cookie, { email: to });
    expect([fourth.statusCode, fourth.json().code]).toEqual([429, 'RATE_LIMITED']);

    const t = await student();
    failNext = true;
    const down = await h.call('POST', '/auth/contact-email/send', t.cookie, {
      email: `down-${uniq()}@example.test`,
    });
    expect([down.statusCode, down.json().code]).toEqual([503, 'EMAIL_NOT_SENT']);
    expect((await h.call('POST', '/auth/logout', t.cookie)).statusCode).toBeLessThan(300);
  });
});
