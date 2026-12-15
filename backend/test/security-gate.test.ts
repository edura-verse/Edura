import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MCP_TOKEN_PREFIX } from '../src/modules/identity/application/sessions.service.js';
import { API_KEY_PREFIX } from '../src/modules/integrations/application/api-keys.js';
import { SecurityService } from '../src/platform/security/security.service.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let sec: SecurityService;
beforeAll(async () => {
  h = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'on' });
  sec = h.app.get(SecurityService);
  sec.sleep = async () => undefined;
}, 120_000);
afterAll(() => h?.close());

const get = (url: string, ip: string, extra: Record<string, string> = {}) =>
  h.app.inject({ method: 'GET', url, headers: { 'x-forwarded-for': ip, ...extra } });

describe('the gate', () => {
  it('refuses a banned address with RATE_LIMITED and a Retry-After', async () => {
    sec.honeypotHit('203.0.113.100', '/v1/admin/backup', 'mcp');
    const res = await get('/v1/billing/plans', '203.0.113.100');
    expect(res.statusCode).toBe(429);
    expect(res.json().code).toBe('RATE_LIMITED');
    const wait = Number(res.headers['retry-after']);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(900);
    expect((await get('/v1/billing/plans', '203.0.113.101')).statusCode).toBe(200); // someone else
  });

  it('never gates a request that carries a session cookie; a forged one just gets the usual 401', async () => {
    sec.honeypotHit('203.0.113.102', '/v1/admin/backup', 'mcp');
    const real = await get('/v1/auth/me', '203.0.113.102', { cookie: h.adminA });
    expect(real.statusCode).toBe(200);
    const forged = await get('/v1/auth/me', '203.0.113.102', { cookie: 'edura_session=forged' });
    expect(forged.statusCode).toBe(401);
    expect(forged.json().code).toBe('AUTH_UNAUTHENTICATED');
  });

  it('a made-up cookie does not get a banned address into sign-in or other public routes', async () => {
    sec.honeypotHit('203.0.113.104', '/v1/admin/backup', 'mcp');
    const r = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: {
        'x-forwarded-for': '203.0.113.104',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        cookie: 'edura_session=made-up',
      },
      payload: { email: 'nobody@example.test', password: 'guess' },
    });
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('RATE_LIMITED');
  });

  it('never gates the health probes', async () => {
    sec.honeypotHit('203.0.113.103', '/v1/admin/backup', 'mcp');
    expect((await get('/healthz', '203.0.113.103')).statusCode).toBe(200);
  });

  it('ignores a private or loopback address (misconfigured proxy), so nobody is gated by it', async () => {
    sec.honeypotHit('10.9.8.7', '/v1/admin/backup', 'mcp');
    expect((await get('/v1/billing/plans', '10.9.8.7')).statusCode).toBe(200);
    expect(sec.score('ip:10.9.8.7')).toBe(0);
  });
});

describe('events', () => {
  it('an origin rejection adds 5', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.110',
      },
      payload: { email: 'a@b.test', password: 'x' },
    });
    expect(res.statusCode).toBe(403);
    expect(sec.score('ip:203.0.113.110')).toBeCloseTo(5, 1);
  });

  it('twenty distinct 404 paths in a minute add 5 once; the same path again adds nothing', async () => {
    for (let i = 0; i < 25; i++) await get(`/v1/nope-${i}`, '203.0.113.111');
    expect(sec.score('ip:203.0.113.111')).toBeCloseTo(5, 1);
    for (let i = 0; i < 30; i++) await get('/v1/nope-same', '203.0.113.112');
    expect(sec.score('ip:203.0.113.112')).toBe(0);
  });

  it('a stale session cookie adds 0.05', async () => {
    await get('/v1/auth/me', '203.0.113.113', { cookie: 'edura_session=expired' });
    expect(sec.score('ip:203.0.113.113')).toBeCloseTo(0.05, 2);
  });
});

describe('watch mode', () => {
  it('scores but never refuses', async () => {
    const w = await harness({ TRUSTED_PROXIES: '127.0.0.1', SECURITY_MODE: 'watch' });
    try {
      const s = w.app.get(SecurityService);
      s.honeypotHit('203.0.113.120', '/v1/admin/backup', 'mcp');
      expect(s.tier('ip:203.0.113.120')).toBe('burning');
      const res = await w.app.inject({
        method: 'GET',
        url: '/v1/billing/plans',
        headers: { 'x-forwarded-for': '203.0.113.120' },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await w.close();
    }
  }, 120_000);
});

describe('honeypots', () => {
  const decoys: [string, string][] = [
    ['GET', '/v1/admin/backup'],
    ['GET', '/v1/admin/users-export'],
    ['GET', '/v1/debug/env'],
    ['POST', '/v1/legacy/login'],
    ['POST', '/v1/oauth/token'],
  ];

  it.each(decoys)(
    '%s %s answers 200 with a decoy token and bans the caller',
    async (method, url) => {
      const ip = `203.0.113.${130 + decoys.findIndex((d) => d[1] === url)}`;
      const res = await h.app.inject({
        method: method as 'GET' | 'POST',
        url,
        headers: { 'x-forwarded-for': ip, origin: 'http://localhost:3000' },
        payload: method === 'POST' ? {} : undefined,
      });
      expect(res.statusCode).toBe(200);
      const token = res.json().access_token as string;
      expect(token.startsWith(MCP_TOKEN_PREFIX) || token.startsWith(API_KEY_PREFIX)).toBe(true);
      expect(sec.isCanary(token)).toBe(true);
      expect((await get('/v1/billing/plans', ip)).statusCode).toBe(429);
    },
  );
});

describe('honeytokens', () => {
  it('a decoy MCP key burns whoever uses it and is answered like any bad key', async () => {
    const token = sec.honeypotHit('203.0.113.140', '/v1/admin/backup', 'mcp');
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/mcp',
      headers: {
        'x-forwarded-for': '203.0.113.141',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('AUTH_UNAUTHENTICATED');
    expect(sec.banRemainingS('203.0.113.141')).toBeGreaterThan(0);
  });

  it('a decoy API key burns whoever uses it', async () => {
    const token = sec.honeypotHit('203.0.113.142', '/v1/debug/env', 'api_key');
    const res = await get('/v1/public/students', '203.0.113.143', {
      authorization: `Bearer ${token}`,
    });
    expect(res.statusCode).toBe(401);
    expect(sec.banRemainingS('203.0.113.143')).toBeGreaterThan(0);
  });

  it('a bad (not decoy) key fails the same way and burns nobody', async () => {
    const res = await get('/v1/public/students', '203.0.113.144', {
      authorization: `Bearer ${API_KEY_PREFIX}not-a-real-key`,
    });
    expect(res.statusCode).toBe(401);
    expect(sec.banRemainingS('203.0.113.144')).toBe(0);
  });
});
