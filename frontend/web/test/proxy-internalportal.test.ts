// @vitest-environment node
// The staff sign-in at /internalportal (PORTAL_PATH=internalportal).
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SITE_DOMAIN', 'edura.ai');
  vi.stubEnv('PORTAL_PATH', 'internalportal');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 401 })),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const page = (url: string) =>
  new NextRequest(url, {
    headers: { host: new URL(url).host, 'sec-fetch-dest': 'document' },
  });

describe('proxy at /internalportal', () => {
  it('passes the main domain straight to the portal, with no mask or sign-in redirect', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://edura.ai/internalportal'));
    expect(r.headers.get('x-middleware-next')).toBe('1');
    expect(r.headers.get('location')).toBeNull();
    expect(r.headers.get('x-middleware-request-x-edura-view')).toBe('portal');
  });

  it('is a 404 on an organization address and other names under the domain', async () => {
    const { proxy } = await import('../proxy');
    for (const host of ['beacon.edura.ai', 'www.edura.ai'])
      expect((await proxy(page(`https://${host}/internalportal`))).status, host).toBe(404);
  });

  it('does not treat a look-alike path as the portal', async () => {
    const { isPortalPath } = await import('../lib/portal-path');
    expect(isPortalPath('/internalportal/quotes')).toBe(true);
    expect(isPortalPath('/internalportalx')).toBe(false);
  });
});
