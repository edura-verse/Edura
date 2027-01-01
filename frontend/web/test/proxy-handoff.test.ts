// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The session /auth/me reports, and every API path the proxy asked for. */
let me: Record<string, unknown> | null;
let asked: string[] = [];
let redeem: () => Response;

beforeEach(() => {
  vi.resetModules();
  asked = [];
  me = { institutionSlug: 'beacon', mustChangePassword: false };
  redeem = () =>
    new Response(null, { status: 204, headers: { 'set-cookie': '__Host-edura=new; Path=/' } });
  vi.stubEnv('SITE_DOMAIN', 'edura.com');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      asked.push(path);
      if (path === '/v1/auth/handoff') return Response.json({ school: 'beacon', ticket: 'T1' });
      if (path === '/v1/auth/handoff/redeem') return redeem();
      return me ? Response.json(me) : new Response(null, { status: 401 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const visit = async (url: string, cookie = 's=1') => {
  const { proxy } = await import('../proxy');
  const headers = { host: new URL(url).host, 'sec-fetch-dest': 'document', cookie };
  return proxy(new NextRequest(url, { headers }));
};

describe('moving a signed-in person to their organization’s address', () => {
  it('sends a portal page there with a one-minute ticket cookie, not in the address', async () => {
    const r = await visit('https://edura.com/students?q=a');
    expect(r.headers.get('location')).toBe('https://beacon.edura.com/students?q=a');
    const cookie = r.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('edura_handoff=T1');
    expect(cookie).toContain('Domain=edura.com');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Max-Age=60');
  });

  it('moves the masked address to the page that was open', async () => {
    const r = await visit('https://edura.com/beacon', 's=1; edura_view=/fees');
    expect(r.headers.get('location')).toBe('https://beacon.edura.com/fees');
  });

  it('moves someone who switched organization while on another one’s address', async () => {
    const r = await visit('https://other.edura.com/dashboard');
    expect(r.headers.get('location')).toBe('https://beacon.edura.com/dashboard');
  });

  it('leaves them where they are while a first step is pending, and on public pages', async () => {
    for (const pending of [
      { mustSetBranding: true },
      { mustVerifyEmail: true },
      { mfaRequired: true, mfaVerified: false, roles: ['owner'] },
    ]) {
      me = { institutionSlug: 'beacon', mustChangePassword: false, ...pending };
      await visit('https://edura.com/dashboard');
    }
    me = { institutionSlug: 'beacon', mustChangePassword: false };
    for (const p of ['/pricing', '/', '/how-it-works']) await visit(`https://edura.com${p}`);
    await visit('https://beacon.edura.com/dashboard');
    expect(asked).not.toContain('/v1/auth/handoff');
  });

  it('moves an administrator who put two-step sign-in off', async () => {
    me = {
      institutionSlug: 'beacon',
      mustChangePassword: false,
      mfaRequired: true,
      mfaVerified: false,
      roles: ['admin'],
    };
    const r = await visit('https://edura.com/dashboard');
    expect(r.headers.get('location')).toBe('https://beacon.edura.com/dashboard');
  });

  it('on arrival trades the ticket for this host’s cookie and drops the ticket', async () => {
    const r = await visit('https://beacon.edura.com/fees', 'edura_handoff=T1');
    expect(r.headers.get('location')).toBe('https://beacon.edura.com/fees');
    const cookies = r.headers.getSetCookie();
    expect(cookies).toContain('__Host-edura=new; Path=/');
    expect(cookies.find((c) => c.startsWith('edura_handoff='))).toContain('Max-Age=0');
  });

  it('drops a ticket the API refuses, so it cannot loop', async () => {
    redeem = () => new Response(null, { status: 401 });
    const r = await visit('https://beacon.edura.com/fees', 'edura_handoff=old');
    const cookies = r.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toContain('Max-Age=0');
  });

  it('remembers the organization, so an old main-address link still leads to it', async () => {
    const moved = await visit('https://edura.com/dashboard');
    const org = moved.headers.getSetCookie().find((c) => c.startsWith('edura_org='));
    expect(org).toContain('edura_org=beacon');
    expect(org).toContain('Domain=edura.com');

    me = null; // the main address's session ended when it moved
    const old = 'edura_org=beacon';
    for (const [from, to] of [
      ['https://edura.com/beacon', 'https://beacon.edura.com/'],
      ['https://edura.com/meet/x?a=1', 'https://beacon.edura.com/meet/x?a=1'],
    ]) {
      expect((await visit(from as string, old)).headers.get('location')).toBe(to);
    }
    // the public site and sign-in stay on the main address, for any other account
    for (const p of ['/', '/login', '/signup', '/pricing']) {
      const r = await visit(`https://edura.com${p}`, old);
      expect(r.headers.get('location') ?? '').not.toContain('beacon.edura.com');
    }
    const bad = await visit('https://edura.com/dashboard', 'edura_org=evil.example');
    expect(bad.headers.get('location') ?? '').not.toContain('evil');
  });
});
