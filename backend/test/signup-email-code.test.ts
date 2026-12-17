import { afterAll, beforeAll, expect, it } from 'vitest';
import { EMAIL } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { harness, uniq } from './harness.js';

// Owner 2026-12-16: the owner's email is confirmed with a code before the organization is made.
let h: Awaited<ReturnType<typeof harness>>;
const sent: { to: string; text: string }[] = [];
const codeFor = (to: string) =>
  /\d{6}/.exec(sent.filter((m) => m.to === to).at(-1)?.text ?? '')?.[0] ?? '';

beforeAll(async () => {
  // The gate on = this server can send email (EMAIL is provided), so sign-up needs a code.
  h = await harness({ CONTACT_EMAIL_GATE: 'on', RATE_LIMIT_IP_PER_MINUTE: '1000000' });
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
const signup = (email: string, emailProof?: string) =>
  post('/signup', {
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

  expect((await signup(email, emailProof)).statusCode).toBe(201);
  // A used code does not verify twice.
  expect((await post('/signup/email-code/verify', { email, code })).statusCode).toBe(400);
});
