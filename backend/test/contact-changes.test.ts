import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL } from '../src/platform/config/tokens.js';
import type { EmailPort } from '../src/platform/email/email.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const mails: { to: string; text: string }[] = [];
const codeFor = (to: string) =>
  /\d{6}/.exec(mails.filter((m) => m.to === to).at(-1)?.text ?? '')?.[0] ?? '';
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

beforeAll(async () => {
  h = await harness({
    CONTACT_EMAIL_GATE: 'on',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  h.app.get<EmailPort>(EMAIL).send = async (m) => {
    mails.push(m);
  };
}, 240_000);
afterAll(async () => {
  await h.close();
});

const contact = async (cookie: string) => (await h.call('GET', '/auth/contact', cookie)).json();
const ask = (cookie: string, field: string, value: string) =>
  h.call('POST', '/auth/contact-change', cookie, { field, value });
const waiting = async (cookie = h.adminA) =>
  (await h.call('GET', '/people/contact-changes', cookie)).json() as {
    id: string;
    userId: string;
    field: string;
    current: string;
    requested: string;
  }[];
const decide = (cookie: string, id: string, what: 'approve' | 'reject', body?: object) =>
  h.call('POST', `/people/contact-changes/${id}/${what}`, cookie, body);
async function confirmEmail(cookie: string, email: string) {
  const limiter = h.app.get(RateLimits).contactCode;
  (limiter as unknown as { hits: Map<string, unknown> }).hits.clear();
  const send = await h.call('POST', '/auth/contact-email/send', cookie, { email });
  expect(send.statusCode, send.body).toBe(200);
  const done = await h.call('POST', '/auth/contact-email/confirm', cookie, {
    email,
    code: codeFor(email),
  });
  expect(done.statusCode, done.body).toBe(204);
}

describe('a wrong email typed by the school', () => {
  it('is changed by the Super Admin, then confirmed by its owner', async () => {
    const t = await h.teacher(h.adminA);
    const right = `right-${uniq()}@example.test`;
    expect((await ask(t.cookie, 'email', right)).statusCode).toBe(204);
    // Asking again replaces the request instead of adding one.
    const better = `better-${uniq()}@example.test`;
    expect((await ask(t.cookie, 'email', better.toUpperCase())).statusCode).toBe(204);
    expect((await contact(t.cookie)).requested).toEqual({ email: better, phone: null });

    const mine = (await waiting()).filter((r) => r.userId === t.userId);
    expect(mine).toMatchObject([{ field: 'email', current: t.email, requested: better }]);
    const id = mine[0]?.id as string;
    const notes = (await h.call('GET', '/communications/notifications', h.adminA)).body;
    expect(notes).toContain('Contact change requested');

    // The Super Admin may correct what was asked.
    expect((await decide(h.adminA, id, 'approve', { value: right })).statusCode).toBe(204);
    expect((await waiting()).filter((r) => r.userId === t.userId)).toEqual([]);
    expect((await contact(t.cookie)).email).toEqual({
      value: right,
      locked: true,
      verified: false,
    });
    await confirmEmail(t.cookie, right);
    expect((await h.call('GET', '/communications/notifications', t.cookie)).statusCode).toBe(200);
    // It is their sign-in email from now on.
    const [row] = (
      await h.db.global((tx) =>
        tx.execute<{ email: string }>(sql`select email from users where id = ${t.userId}`),
      )
    ).rows;
    expect(row?.email).toBe(right);
    // Decided requests cannot be decided again.
    expect((await decide(h.adminA, id, 'reject')).statusCode).toBe(404);
  });

  it('is decided by the Super Admin of that organization only', async () => {
    const t = await h.teacher(h.adminA);
    const asked = `new-${uniq()}@example.test`;
    await ask(t.cookie, 'email', asked);
    const id = (await waiting()).find((r) => r.userId === t.userId)?.id as string;

    expect((await waiting(h.adminB)).map((r) => r.id)).not.toContain(id);
    expect((await decide(h.adminB, id, 'approve', { value: asked })).statusCode).toBe(404);
    // A teacher cannot, even with their own contact confirmed.
    const other = await h.teacher(h.adminA);
    await confirmEmail(other.cookie, other.email);
    expect((await h.call('GET', '/people/contact-changes', other.cookie)).statusCode).toBe(403);
    expect((await decide(other.cookie, id, 'approve', { value: asked })).statusCode).toBe(403);

    expect((await decide(h.adminA, id, 'reject')).statusCode).toBe(204);
    expect((await contact(t.cookie)).email.value).toBe(t.email);
    expect((await contact(t.cookie)).requested.email).toBeNull();
  });

  it('cannot take another account’s sign-in email', async () => {
    const t = await h.teacher(h.adminA);
    const u = await h.teacher(h.adminA);
    await ask(t.cookie, 'email', u.email);
    const id = (await waiting()).find((r) => r.userId === t.userId)?.id as string;
    const res = await decide(h.adminA, id, 'approve', { value: u.email });
    expect([res.statusCode, res.json().code]).toEqual([409, 'PEOPLE_EMAIL_IN_USE']);
    expect((await waiting()).map((r) => r.id)).toContain(id);
  });

  it('is only asked about when the school typed it', async () => {
    const s = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: s.username }, s.tempPassword);
    const res = await ask(cookie, 'email', `mine-${uniq()}@example.test`);
    expect([res.statusCode, res.json().code]).toEqual([400, 'VALIDATION_FAILED']);
  });
});
