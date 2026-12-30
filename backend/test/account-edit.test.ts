import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import { PASSWORD } from './fixtures.js';
import { harness, uniq } from './harness.js';

// QA round 2, issue 14: the Super Admin has nobody to ask, so changes their own name and email.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const sent: { to: string; text: string }[] = [];
const codeFor = (to: string) =>
  /\d{6}/.exec(sent.filter((m) => m.to === to).at(-1)?.text ?? '')?.[0] ?? '';

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
  h.app.get<EmailPort>(EMAIL).send = async (m) => {
    sent.push(m);
  };
}, 240_000);
afterAll(async () => {
  await h.close();
});

const account = (cookie: string) =>
  h.ok<{ displayName: string; email: string | null; canEdit: boolean }>(
    h.call('GET', '/auth/account', cookie),
  );
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;

describe('editing my own name and email', () => {
  it('lets the Super Admin, with their password and a code to the new address', async () => {
    expect((await account(h.adminA)).canEdit).toBe(true);
    await h.ok(h.call('PATCH', '/auth/account', h.adminA, { displayName: 'Renamed Owner' }), 204);
    expect((await account(h.adminA)).displayName).toBe('Renamed Owner');

    const next = `new-${uniq()}@example.test`;
    const ask = (email: string, password = PASSWORD) => {
      h.app.get(RateLimits).mfaConfirm.reset(`pw:${h.A.ownerUserId}`);
      return h.call('POST', '/auth/account/email/send', h.adminA, { email, password });
    };
    expect(code(await ask(next, 'not-the-password'))).toBe('AUTH_CURRENT_PASSWORD_INCORRECT');
    expect(code(await ask(h.B.ownerEmail))).toBe('PEOPLE_EMAIL_IN_USE');
    expect((await ask(next)).statusCode).toBe(200);
    const confirm = (value: string) =>
      h.call('POST', '/auth/account/email/confirm', h.adminA, { email: next, code: value });
    expect(code(await confirm(codeFor(next) === '000000' ? '111111' : '000000'))).toBe(
      'AUTH_EMAIL_CODE_INCORRECT',
    );
    expect((await confirm(codeFor(next))).statusCode).toBe(204);
    expect((await account(h.adminA)).email).toBe(next);
    // The old address is told, and the new one signs in.
    expect(sent.some((m) => m.to === h.A.ownerEmail)).toBe(true);
    expect((await h.login({ email: next, password: PASSWORD })).res.statusCode).toBe(200);
    expect((await h.login({ email: h.A.ownerEmail, password: PASSWORD })).res.statusCode).toBe(401);
  }, 60_000);

  it('is refused to everyone else', async () => {
    const teacher = await h.teacher(h.adminA);
    expect((await account(teacher.cookie)).canEdit).toBe(false);
    expect(
      (await h.call('PATCH', '/auth/account', teacher.cookie, { displayName: 'New Name' }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await h.call('POST', '/auth/account/email/send', teacher.cookie, {
          email: `x-${uniq()}@example.test`,
          password: 'anything',
        })
      ).statusCode,
    ).toBe(403);
  }, 60_000);
});
