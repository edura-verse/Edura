// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SITE_DOMAIN', 'edura.ai');
  vi.stubEnv('PORTAL_PATH', '_hidden-portal-xyz'); // must match /^_[a-z0-9-]{12,}$/ (lib/portal-path.ts)
  // Signed out: the proxy's /auth/me lookup is never reached without a cookie.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 401 })),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const page = (url: string, headers: Record<string, string> = {}) =>
  new NextRequest(url, {
    headers: { host: new URL(url).host, 'sec-fetch-dest': 'document', ...headers },
  });

describe('proxy on a school address', () => {
  it('hides the owner portal', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://beacon.edura.ai/_hidden-portal-xyz/login'));
    expect(r.status).toBe(404);
    // ...but the main domain still serves it
    const main = await proxy(page('https://edura.ai/_hidden-portal-xyz/login'));
    expect(main.status).not.toBe(404);
  });

  it('never serves the owner portal on any host but the main domain (www, non-school names)', async () => {
    const { proxy } = await import('../proxy');
    for (const host of ['www.edura.ai', 'ab.edura.ai', 'a.b.edura.ai'])
      expect((await proxy(page(`https://${host}/_hidden-portal-xyz/login`))).status, host).toBe(
        404,
      );
  });

  it('masks to / and opens the sign-in page for a signed-out visitor', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://beacon.edura.ai/'));
    expect(r.headers.get('x-middleware-rewrite')).toMatch(/\/login$/);
    expect(r.headers.get('x-middleware-request-x-edura-school')).toBe('beacon');
  });

  it('a remembered public home page on a school address opens sign-in instead', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://beacon.edura.ai/', { cookie: 'edura_view=%2Fpricing' }));
    expect(r.headers.get('x-middleware-rewrite')).toMatch(/\/login$/);
  });

  it('sends sign-up to the main domain', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://beacon.edura.ai/signup'));
    expect(r.headers.get('location')).toBe('https://edura.ai/signup');
  });

  it('ignores a visitor-sent x-edura-school on the main domain and the API', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://edura.ai/', { 'x-edura-school': 'beacon' }));
    expect(r.headers.get('x-middleware-request-x-edura-school')).toBeNull();
    const api = await proxy(page('https://edura.ai/api/v1/x', { 'x-edura-school': 'beacon' }));
    expect(api.headers.get('x-middleware-request-x-edura-school')).toBeNull();
    // the main domain's signed-out home stays the public home page
    expect(r.headers.get('x-middleware-rewrite')).toMatch(/edura\.ai\/$/);
  });
});

describe('proxy on other names under the domain', () => {
  it('sends www and non-school names to the main domain', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://www.edura.ai/pricing?x=1'));
    expect(r.headers.get('location')).toBe('https://edura.ai/pricing?x=1');
  });
});
