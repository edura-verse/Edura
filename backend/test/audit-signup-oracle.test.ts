import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { harness, uniq } from './harness.js';

// Security audit F14 (signup-global-email-oracle): sign-up with a taken school code answered
// SIGNUP_EMAIL_UNAVAILABLE for an email with an Edura account and SIGNUP_CODE_UNAVAILABLE otherwise.
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => h?.close());

const signup = (schoolCode: string, email: string) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/signup',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload: {
      organizationName: 'Probe Org',
      type: 'school',
      schoolCode,
      address: '1 Test Road',
      city: 'Lahore',
      phone: '0300 1234567',
      contactEmail: 'office@school.test',
      adminName: 'Probe Admin',
      email,
      password: 'probe password 123',
      students: 1,
      teachers: 1,
    },
  });
const counts = async () =>
  (
    await h.db.withPlatform({ actor: 't', action: 't.count', reason: 'fixture' }, (tx) =>
      tx.execute<{ u: number; i: number }>(
        sql`select (select count(*)::int from users) u, (select count(*)::int from institutions) i`,
      ),
    )
  ).rows[0];

it('a taken school code answers the same whether or not the email has an account', async () => {
  const st = await h.student(h.adminB); // a guardian of tenant B
  const before = await counts();
  const taken = h.A.slug;
  const answers = [];
  for (const email of [st.guardianEmail, h.B.ownerEmail, `nobody-${uniq()}@example.test`]) {
    const r = await signup(taken, email);
    const { code, title, status } = r.json();
    answers.push({ statusCode: r.statusCode, code, title, status });
  }
  expect(answers[0]).toEqual({
    statusCode: 409,
    code: 'SIGNUP_UNAVAILABLE',
    title: 'That email address or organization code cannot be used to sign up',
    status: 409,
  });
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[2]).toEqual(answers[0]);
  expect(await counts()).toEqual(before);
}, 120_000);
