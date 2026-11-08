import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

/** GET /auth/account: a person's own details, never anyone else's. */
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
});
afterAll(() => h.close());

describe('my account', () => {
  it('needs a session', async () => {
    expect((await h.call('GET', '/auth/account', '')).statusCode).toBe(401);
  });

  it('shows the owner their email, roles and the sign-in that just happened', async () => {
    const a = await h.ok<{
      email: string;
      roles: { key: string }[];
      signIns: string[];
      memberSince: string;
    }>(h.call('GET', '/auth/account', h.adminA));
    expect(a.email).toBe(h.A.ownerEmail);
    expect(a.roles.map((r) => r.key)).toContain('owner');
    expect(a.signIns.length).toBeGreaterThan(0);
    expect(a.memberSince).toBeTruthy();
  });

  it("another school's owner sees only their own account", async () => {
    const b = await h.ok<{ email: string; roles: { key: string }[] }>(
      h.call('GET', '/auth/account', h.adminB),
    );
    expect(b.email).toBe(h.B.ownerEmail);
    expect(b.email).not.toBe(h.A.ownerEmail);
  });
});
