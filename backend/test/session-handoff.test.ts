import { afterAll, beforeAll, expect, it } from 'vitest';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// The sign-in moves to <code>.<domain> with a ticket: once only, for that organization only.
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 240_000);
afterAll(async () => h?.close());

const redeem = (ticket: string, school: string) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/auth/handoff/redeem',
    headers: { 'content-type': 'application/json' },
    payload: { ticket, school },
  });
const me = (cookie: string) => h.call('GET', '/auth/me', cookie);

it('moves a session to a new cookie once, and only for its own organization', async () => {
  const { cookie } = await h.login({ email: h.A.ownerEmail, password: PASSWORD });
  const slug = (await me(cookie)).json().institutionSlug as string;
  const { ticket, school } = (await h.call('POST', '/auth/handoff', cookie)).json();
  expect(school).toBe(slug);

  expect((await redeem(ticket, 'another-school')).statusCode).toBe(401);
  // one character changed inside the sealed part
  const forged = `${ticket.slice(0, 30)}${ticket[30] === 'A' ? 'B' : 'A'}${ticket.slice(31)}`;
  expect((await redeem(forged, slug)).statusCode).toBe(401);
  expect((await me(cookie)).statusCode).toBe(200); // refused tickets change nothing

  const ok = await redeem(ticket, slug);
  expect(ok.statusCode).toBe(204);
  const next = `edura_session=${ok.cookies.find((c) => c.name === 'edura_session')?.value}`;
  expect((await me(next)).json().institutionSlug).toBe(slug);
  expect((await me(cookie)).statusCode).toBe(401); // the old cookie is finished
  expect((await redeem(ticket, slug)).statusCode).toBe(401); // and so is the ticket
});

it('needs a signed-in person to make a ticket', async () => {
  expect((await h.call('POST', '/auth/handoff', '')).statusCode).toBe(401);
});
