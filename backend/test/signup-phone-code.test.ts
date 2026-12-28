import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { EMAIL, WHATSAPP_CODES } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import type { WhatsAppCodePort } from '../src/platform/whatsapp/codes.js';
import { harness, uniq } from './harness.js';

// Owner 2026-12-27: whoever registers an organization confirms their email and their number.
let h: Awaited<ReturnType<typeof harness>>;
const mails: { to: string; text: string }[] = [];
const messages: { to: string; code: string }[] = [];

beforeAll(async () => {
  h = await harness({
    SIGNUP_EMAIL_CODE: 'on',
    WHATSAPP_CODES: 'log',
    CONTACT_EMAIL_GATE: 'on',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
  });
  h.app.get<EmailPort>(EMAIL).send = async (m) => {
    mails.push(m);
  };
  h.app.get<WhatsAppCodePort>(WHATSAPP_CODES).send = async (m) => {
    messages.push(m);
  };
}, 240_000);
afterAll(async () => h?.close());

const post = (url: string, payload: object) =>
  h.app.inject({
    method: 'POST',
    url: `/v1${url}`,
    remoteAddress: '198.51.100.30',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload,
  });

it('creates the organization only once the number is confirmed too, and keeps both', async () => {
  (h.app.get(RateLimits).signupCodeEmail as unknown as { hits: Map<string, unknown> }).hits.clear();
  const email = `owner-${uniq()}@example.test`;
  await post('/signup/email-code', { email });
  const emailCode = /\d{6}/.exec(mails.at(-1)?.text ?? '')?.[0];
  const { emailProof } = (
    await post('/signup/email-code/verify', { email, code: emailCode })
  ).json();

  const tail = String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
  const ownerPhone = `0301 ${tail}`;
  const body = {
    organizationName: 'Phone Test School',
    type: 'school',
    schoolCode: `phone-${uniq()}`,
    address: '1 Test Road',
    city: 'Lahore',
    phone: '0300 1234567',
    contactEmail: 'office@school.test',
    adminName: 'Phone Admin',
    email,
    password: 'a long enough password',
    students: 10,
    teachers: 2,
    emailProof,
    ownerPhone,
  };
  const none = await post('/signup', body);
  expect([none.statusCode, none.json().code]).toEqual([403, 'AUTH_PHONE_VERIFICATION_REQUIRED']);

  const send = await post('/signup/phone-code', { phone: ownerPhone });
  expect(send.json()).toEqual({ required: true, expiresInS: 600 });
  expect(messages.at(-1)?.to).toBe(`92301${tail}`);
  const code = messages.at(-1)?.code as string;
  const wrong = await post('/signup/phone-code/verify', {
    phone: ownerPhone,
    code: code === '000000' ? '111111' : '000000',
  });
  expect([wrong.statusCode, wrong.json().code]).toEqual([400, 'AUTH_PHONE_CODE_INCORRECT']);
  const { phoneProof } = (
    await post('/signup/phone-code/verify', { phone: ownerPhone, code })
  ).json();

  // The proof is for that number only.
  const other = await post('/signup', { ...body, ownerPhone: '0302 7654321', phoneProof });
  expect(other.statusCode).toBe(403);

  const done = await post('/signup', { ...body, phoneProof });
  expect(done.statusCode, done.body).toBe(201);
  const [row] = (
    await h.db.global((tx) =>
      tx.execute<{ contact_email: string; e: boolean; p: boolean; contact_phone: string }>(sql`
        select contact_email, contact_email_verified_at is not null as e,
          contact_phone_verified_at is not null as p, contact_phone
        from users where email = ${email}`),
    )
  ).rows;
  expect(row).toMatchObject({ contact_email: email, e: true, p: true });
  expect(row?.contact_phone).toMatch(/^v1\./);
});
