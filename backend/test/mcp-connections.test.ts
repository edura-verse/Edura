import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stepAt, totpAt } from '../src/modules/identity/application/totp.js';
import { auditLog } from '../src/platform/audit/schema.js';
import { PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

// Profile -> Connected AI apps (spec 2026-11-30 §5.2).
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 120_000);
afterAll(() => h?.close());

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function unbase32(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '')) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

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

  it('an account with two-step verification must give a fresh code', async () => {
    const k = await h.student(h.adminA);
    let cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', cookie));
    const key = unbase32(secret);
    const confirmed = await h.call('POST', '/auth/mfa/confirm', cookie, {
      code: totpAt(key, stepAt(Date.now())),
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    cookie = `edura_session=${confirmed.cookies.find((c) => c.name === 'edura_session')?.value}`;
    const pw = 'a brand new password';
    const none = await h.call('POST', '/ai-connections', cookie, { label: 'x', password: pw });
    expect(none.json().code).toBe('AUTH_MFA_CODE_REQUIRED');
    const wrong = await h.call('POST', '/ai-connections', cookie, {
      label: 'x',
      password: pw,
      code: '000000',
    });
    expect(wrong.json().code).toBe('AUTH_MFA_INVALID_CODE');
    const ok = await h.call('POST', '/ai-connections', cookie, {
      label: 'x',
      password: pw,
      code: totpAt(key, stepAt(Date.now()) + 1),
    });
    expect(ok.statusCode, ok.body).toBe(201);
  });

  it('creating and removing a key is in the audit log, never the key', async () => {
    const { id, token } = await h.ok<{ id: string; token: string }>(
      create(h.adminA, 'audited'),
      201,
    );
    await h.ok(h.call('DELETE', `/ai-connections/${id}`, h.adminA), 204);
    const rows = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.institutionId, h.A.institutionId), eq(auditLog.entityId, id))),
    );
    expect(rows.map((r) => r.action).sort()).toEqual([
      'mcp.connection_created',
      'mcp.connection_removed',
    ]);
    expect(JSON.stringify(rows)).not.toContain(token);
  });
});
