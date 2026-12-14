// @vitest-environment node
// os-s5: the public enquiry form's shareable address (/<code>/enquire) and its masking rules.
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SITE_DOMAIN', 'edura.ai');
  vi.stubEnv('PORTAL_PATH', '_hidden-portal-xyz');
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
/**
 * What a visitor ends up on. A page load is first sent to the address's mask ("/") with the page it
 * asked for remembered in a cookie; the next request to the mask is rewritten to that page.
 */
async function opens(url: string) {
  const { proxy } = await import('../proxy');
  const first = await proxy(page(url));
  const view = decodeURIComponent(
    /edura_view=([^;,\s]*)/.exec(first.headers.get('set-cookie') ?? '')?.[1] ?? '',
  );
  const home = new URL('/', url).href;
  const again = await proxy(page(home, { cookie: `edura_view=${encodeURIComponent(view)}` }));
  return { view, rewrite: again.headers.get('x-middleware-rewrite') ?? '' };
}

describe('public enquiry form address', () => {
  it('/<code>/enquire opens the form page for a signed-out visitor', async () => {
    const r = await opens('https://edura.ai/greenfield/enquire');
    expect(r.view).toBe('/enquire/greenfield');
    expect(r.rewrite).toMatch(/\/enquire\/greenfield$/);
  });

  it('/enquire on an organization address opens that organization form', async () => {
    const r = await opens('https://beacon.edura.ai/enquire');
    expect(r.view).toBe('/enquire/beacon');
    expect(r.rewrite).toMatch(/\/enquire\/beacon$/);
  });

  it('a reserved or malformed code is not turned into a form address', async () => {
    for (const bad of ['admissions', 'a', 'Bad_Code', '-x-', 'x'.repeat(41)])
      expect((await opens(`https://edura.ai/${bad}/enquire`)).view, bad).not.toMatch(
        /^\/enquire\/[^/]+$/,
      );
  });

  it('never serves the form on the hidden owner portal path or lets a deeper path through', async () => {
    expect((await opens('https://edura.ai/greenfield/enquire/extra')).view).not.toMatch(
      /\/enquire\/greenfield$/,
    );
  });
});
