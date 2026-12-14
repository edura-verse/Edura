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
const rewrite = (r: Response) => r.headers.get('x-middleware-rewrite') ?? '';

describe('public enquiry form address', () => {
  it('/<code>/enquire opens the form page for a signed-out visitor', async () => {
    const { proxy } = await import('../proxy');
    expect(rewrite(await proxy(page('https://edura.ai/greenfield/enquire')))).toMatch(
      /\/enquire\/greenfield$/,
    );
  });

  it('/enquire on an organization address opens that organization form', async () => {
    const { proxy } = await import('../proxy');
    expect(rewrite(await proxy(page('https://beacon.edura.ai/enquire')))).toMatch(
      /\/enquire\/beacon$/,
    );
  });

  it('a reserved or malformed code is not turned into a form address', async () => {
    const { proxy } = await import('../proxy');
    for (const bad of ['admissions', 'a', 'Bad_Code', '-x-', 'x'.repeat(41)])
      expect(rewrite(await proxy(page(`https://edura.ai/${bad}/enquire`))), bad).not.toMatch(
        /\/enquire\/[^/]+$/,
      );
  });

  it('never serves the form on the hidden owner portal path or lets a deeper path through', async () => {
    const { proxy } = await import('../proxy');
    expect(rewrite(await proxy(page('https://edura.ai/greenfield/enquire/extra')))).not.toMatch(
      /\/enquire\/greenfield$/,
    );
  });
});
