import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { EMAIL } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import { harness, uniq } from './harness.js';

// Owner 2026-12-16: the owner's email is confirmed with a code before the organization is made.
let h: Awaited<ReturnType<typeof harness>>;
const sent: { to: string; text: string }[] = [];
const codeFor = (to: string) =>
  /\d{6}/.exec(sent.filter((m) => m.to === to).at(-1)?.text ?? '')?.[0] ?? '';

beforeAll(async () => {
  // Its own switch: the students' and parents' step stays off here.
  h = await harness({ SIGNUP_EMAIL_CODE: 'on', RATE_LIMIT_IP_PER_MINUTE: '1000000' });
  h.app.get<EmailPort>(EMAIL).send = async (m) => {
    sent.push(m);
  };
}, 240_000);
afterAll(async () => h?.close());

const post = (url: string, payload: object) =>
  h.app.inject({
    method: 'POST',
    url: `/v1${url}`,
    remoteAddress: '198.51.100.20', // its own address: the sign-up limit is per IP
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload,
  });
const signup = (email: string, emailProof?: string, ownerPhone?: string) =>
  post('/signup', {
    ownerPhone,
    organizationName: 'Code Test School',
    type: 'school',
    schoolCode: `code-${uniq()}`,
    address: '1 Test Road',
    city: 'Lahore',
    phone: '0300 1234567',
    contactEmail: 'office@school.test',
    adminName: 'Code Admin',
    email,
    password: 'a long enough password',
    students: 10,
    teachers: 2,
    emailProof,
  });

it('creates the organization only after a code sent to the email is entered', async () => {
  const email = `owner-${uniq()}@example.test`;
  const none = await signup(email);
  expect([none.statusCode, none.json().code]).toEqual([403, 'AUTH_EMAIL_VERIFICATION_REQUIRED']);

  const send = await post('/signup/email-code', { email: email.toUpperCase() });
  expect(send.json()).toEqual({ required: true, expiresInS: 600 });
  const code = codeFor(email);
  expect(code).toMatch(/^\d{6}$/);

  const wrong = await post('/signup/email-code/verify', {
    email,
    code: code === '000000' ? '111111' : '000000',
  });
  expect([wrong.statusCode, wrong.json().code]).toEqual([400, 'AUTH_EMAIL_CODE_INCORRECT']);

  const ok = await post('/signup/email-code/verify', { email, code });
  const { emailProof } = ok.json() as { emailProof: string };
  expect(ok.statusCode).toBe(200);

  // The proof is for that email only, and cannot be forged or stretched.
  const other = await signup(`other-${uniq()}@example.test`, emailProof);
  expect(other.statusCode).toBe(403);
  const [exp, mac] = emailProof.split('.');
  expect((await signup(email, `${Number(exp) + 1}.${mac}`)).statusCode).toBe(403);
  expect((await signup(email, `${exp}.${'0'.repeat(64)}`)).statusCode).toBe(403);

  expect((await signup(email, emailProof, '0301 2345678')).statusCode).toBe(201);
  // This server has no WhatsApp sender: the email is kept as confirmed, the number is not asked.
  const [row] = (
    await h.db.global((tx) =>
      tx.execute<{ e: boolean; p: boolean; kept: boolean }>(sql`
        select contact_email_verified_at is not null as e, contact_phone is not null as kept,
          contact_phone_verified_at is not null as p from users where email = ${email}`),
    )
  ).rows;
  expect(row).toEqual({ e: true, p: false, kept: true });
  // A used code does not verify twice.
  expect((await post('/signup/email-code/verify', { email, code })).statusCode).toBe(400);
});

it('sends a new code on resend, after a 30-second wait per email, and only the newest works', async () => {
  const email = `resend-${uniq()}@example.test`;
  expect((await post('/signup/email-code', { email })).statusCode).toBe(200);
  const first = codeFor(email);

  const soon = await post('/signup/email-code', { email });
  expect([soon.statusCode, soon.json().code]).toEqual([429, 'RATE_LIMITED']);
  expect(Number(soon.headers['retry-after'])).toBeGreaterThan(0);
  expect(Number(soon.headers['retry-after'])).toBeLessThanOrEqual(30);

  // Past the wait (the limiter is in-process, so clear its window instead of sleeping).
  (h.app.get(RateLimits).signupCodeEmail as unknown as { hits: Map<string, unknown> }).hits.clear();
  expect((await post('/signup/email-code', { email })).statusCode).toBe(200);
  const second = codeFor(email);
  expect(sent.filter((m) => m.to === email)).toHaveLength(2);

  if (first !== second)
    expect((await post('/signup/email-code/verify', { email, code: first })).statusCode).toBe(400);
  expect((await post('/signup/email-code/verify', { email, code: second })).statusCode).toBe(200);
});

it('does not count a code whose email could not be sent', async () => {
  const email = `down-${uniq()}@example.test`;
  const port = h.app.get<EmailPort>(EMAIL);
  const working = port.send;
  const limiter = h.app.get(RateLimits).signupCodeEmail;
  port.send = async () => {
    throw new Error('Resend answered 500');
  };
  for (let i = 0; i < 4; i++) {
    limiter.reset(email);
    const down = await post('/signup/email-code', { email });
    expect([down.statusCode, down.json().code]).toEqual([503, 'EMAIL_NOT_SENT']);
  }
  port.send = working;
  limiter.reset(email);
  expect((await post('/signup/email-code', { email })).statusCode).toBe(200);
});
