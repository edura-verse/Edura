// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** What the API's public host-lookup answers, per domain: a code (verified) or 404 (nobody). */
let lookups: string[] = [];
let answer: (domain: string) => Response = () => new Response(null, { status: 404 });

beforeEach(() => {
  vi.resetModules();
  lookups = [];
  answer = () => new Response(null, { status: 404 });
  vi.stubEnv('SITE_DOMAIN', 'edura.com');
  vi.stubEnv('PORTAL_PATH', '_hidden-portal-xyz');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const m = /\/v1\/host-lookup\/([^/?]+)/.exec(String(url));
      if (!m?.[1]) return new Response(null, { status: 401 }); // /auth/me: signed out
      const domain = decodeURIComponent(m[1]);
      lookups.push(domain);
      return answer(domain);
    }),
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

describe('proxy on an organization’s own domain (edura.<its domain>)', () => {
  it('treats a verified domain as that organization’s address: sign-in page, no owner portal', async () => {
    answer = () => Response.json({ code: 'zenithofficial' });
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://edura.zenithofficial.com/'));
    expect(r.headers.get('x-middleware-rewrite')).toMatch(/\/login$/);
    expect(r.headers.get('x-middleware-request-x-edura-school')).toBe('zenithofficial');
    expect(lookups).toEqual(['zenithofficial.com']);
    const portal = await proxy(page('https://edura.zenithofficial.com/_hidden-portal-xyz/login'));
    expect(portal.status).toBe(404);
  });

  it('sends sign-up to the main domain, like any school address', async () => {
    answer = () => Response.json({ code: 'zenithofficial' });
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://edura.zenithofficial.com/signup'));
    expect(r.headers.get('location')).toBe('https://edura.com/signup');
  });

  it('sends a domain nobody verified to the main domain, never serving it', async () => {
    const { proxy } = await import('../proxy');
    // "/" and not "/pricing": a verified domain is sent to the main site for /pricing too, so only
    // "/" tells the two apart (verified: sign-in page on the same host; unverified: main site).
    const r = await proxy(page('https://edura.attacker.example/'));
    expect(r.headers.get('location')).toBe('https://edura.com/');
    expect(r.headers.get('x-middleware-request-x-edura-school')).toBeNull();
  });

  it('remembers an answer for a while: one lookup for a run of requests', async () => {
    answer = () => Response.json({ code: 'zenithofficial' });
    const { proxy } = await import('../proxy');
    for (let i = 0; i < 3; i++) await proxy(page('https://edura.zenithofficial.com/'));
    expect(lookups).toHaveLength(1);
  });

  it('does not decide anything when the API cannot answer (no school, no redirect)', async () => {
    answer = () => new Response(null, { status: 503 });
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://edura.zenithofficial.com/'));
    expect(r.headers.get('x-middleware-request-x-edura-school')).toBeNull();
    expect(r.headers.get('location')).toBeNull();
    // ...and the failure is not remembered: the next visit asks again
    await proxy(page('https://edura.zenithofficial.com/'));
    expect(lookups).toHaveLength(2);
  });

  it('ignores a visitor-sent x-edura-school on an own domain nobody verified', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(
      page('https://edura.attacker.example/', { 'x-edura-school': 'zenithofficial' }),
    );
    expect(r.headers.get('x-middleware-request-x-edura-school')).toBeNull();
  });

  it('leaves API calls alone: the organization reaches the API in the sign-in request itself, never from the address', async () => {
    const { proxy } = await import('../proxy');
    await proxy(page('https://edura.com/'));
    await proxy(page('https://beacon.edura.com/'));
    await proxy(page('https://edura.zenithofficial.com/api/v1/x'));
    expect(lookups).toEqual([]);
  });
});
