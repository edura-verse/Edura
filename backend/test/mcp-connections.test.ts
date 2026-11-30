import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// Profile -> Connected AI apps (spec 2026-11-30 §5.2).
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 120_000);
afterAll(() => h?.close());

const create = (cookie: string, label = 'My laptop', password = PASSWORD) =>
  h.call('POST', '/ai-connections', cookie, { label, password });

describe('ai connections', () => {
  it('creates a key shown once, lists it without the key, removes it', async () => {
    const made = await h.ok<{ id: string; token: string }>(create(h.adminA), 201);
    expect(made.token).toMatch(/^edura_mcp_[A-Za-z0-9_-]{43}$/);
    const list = await h.ok<{ id: string; label: string }[]>(
      h.call('GET', '/ai-connections', h.adminA),
    );
    expect(list.find((c) => c.id === made.id)?.label).toBe('My laptop');
    expect(JSON.stringify(list)).not.toContain(made.token);
    expect((await h.call('DELETE', `/ai-connections/${made.id}`, h.adminA)).statusCode).toBe(204);
    expect((await h.call('DELETE', `/ai-connections/${made.id}`, h.adminA)).statusCode).toBe(404);
  });

  it('needs the right password', async () => {
    const r = await create(h.adminA, 'x', 'wrong password');
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe('AUTH_CURRENT_PASSWORD_INCORRECT');
  });

  it('a key used as a browser cookie is refused everywhere', async () => {
    const { token } = await h.ok<{ token: string }>(create(h.adminA), 201);
    expect((await h.call('GET', '/auth/me', `edura_session=${token}`)).statusCode).toBe(401);
    expect((await h.call('GET', '/people/students', `edura_session=${token}`)).statusCode).toBe(
      401,
    );
  });

  it('another user cannot remove my key', async () => {
    const { id } = await h.ok<{ id: string }>(create(h.adminA), 201);
    expect((await h.call('DELETE', `/ai-connections/${id}`, h.adminB)).statusCode).toBe(404);
  });

  it('stops at five', async () => {
    const { cookie } = await h.login({ email: h.B.ownerEmail, password: PASSWORD });
    for (let i = 0; i < 5; i++) await h.ok(create(cookie, `k${i}`), 201);
    const sixth = await create(cookie, 'six');
    expect(sixth.statusCode).toBe(409);
    expect(sixth.json().code).toBe('MCP_CONNECTION_LIMIT');
  });
});
