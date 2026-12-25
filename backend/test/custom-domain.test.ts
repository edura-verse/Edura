import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  normaliseDomain,
  siteLabel,
} from '../src/modules/academics/application/custom-domain.service.js';
import { DnsResolver } from '../src/platform/dns/dns-resolver.js';
import { harness, uniq } from './harness.js';

/**
 * An organization's own domain (owner request 2026-12-24): type a domain, add a TXT and a CNAME
 * record, check; only then is edura.<domain> a sign-in address for that organization. DNS is faked.
 */
let h: Awaited<ReturnType<typeof harness>>;
const txt = new Map<string, string[]>();
const cname = new Map<string, string[]>();
let dnsDown = false;

beforeAll(async () => {
  h = await harness({ SITE_DOMAIN: 'edura.com', CUSTOM_DOMAIN_TARGET: 'edura.com' });
  const dns = h.app.get(DnsResolver);
  vi.spyOn(dns, 'txt').mockImplementation(async (name) => {
    if (dnsDown) throw new Error('SERVFAIL');
    return txt.get(name) ?? [];
  });
  vi.spyOn(dns, 'cname').mockImplementation(async (name) => cname.get(name) ?? []);
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const domainName = () => `d${uniq()}.com`;

/** A request that arrives from `origin`, as a browser on that address would send it. */
const from = (origin: string, cookie: string) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/settings/domain/verify',
    headers: { cookie, origin },
  });

interface View {
  enabled: boolean;
  label: string;
  domain: string | null;
  state: 'none' | 'pending' | 'connected';
  address: string | null;
  records: { type: string; name: string; value: string }[];
}
interface Verify {
  status: View;
  check: { verified: boolean; reason: string; routing: boolean | null };
}

describe('typing a domain', () => {
  it('accepts a bare domain, a web address or the full edura address, and saves it lower-case', () => {
    expect(normaliseDomain('zenithofficial.com', 'edura.com')).toBe('zenithofficial.com');
    expect(normaliseDomain(' https://ZenithOfficial.com/login?x=1 ', 'edura.com')).toBe(
      'zenithofficial.com',
    );
    expect(normaliseDomain('edura.zenithofficial.com', 'edura.com')).toBe('zenithofficial.com');
    expect(normaliseDomain('zenithofficial.com.', undefined)).toBe('zenithofficial.com');
  });

  it('refuses things that are not a domain, and Edura’s own domain', () => {
    for (const bad of [
      '',
      'zenith',
      'not a domain',
      '192.168.0.1',
      'a_b.com',
      '-a.com',
      'edura.com',
      'x.edura.com',
    ])
      expect(() => normaliseDomain(bad, 'edura.com'), bad).toThrow();
  });

  it('takes its first word from the product domain, "edura" when there is none', () => {
    expect(siteLabel('edura.com')).toBe('edura');
    expect(siteLabel('learn.example.org')).toBe('learn');
    expect(siteLabel('localhost')).toBe('edura');
    expect(siteLabel(undefined)).toBe('edura');
  });
});

describe('connecting a domain', () => {
  it('starts empty, then gives the two records to add', async () => {
    const none = await h.ok<View>(h.call('GET', '/settings/domain', h.adminA));
    expect(none).toMatchObject({ enabled: true, label: 'edura', state: 'none', records: [] });

    const domain = domainName();
    const v = await h.ok<View>(
      h.call('PUT', '/settings/domain', h.adminA, { domain: `https://${domain.toUpperCase()}/` }),
    );
    expect(v).toMatchObject({ domain, state: 'pending', address: null });
    expect(v.records).toEqual([
      {
        type: 'TXT',
        name: `_edura-challenge.${domain}`,
        value: expect.stringMatching(/^edura-domain-verification=[0-9a-f]{32}$/),
      },
      { type: 'CNAME', name: `edura.${domain}`, value: 'edura.com' },
    ]);
    // typing the same domain again keeps the same token
    const again = await h.ok<View>(h.call('PUT', '/settings/domain', h.adminA, { domain }));
    expect(again.records[0]?.value).toBe(v.records[0]?.value);
    await h.ok(h.call('DELETE', '/settings/domain', h.adminA));
  });

  it('answers a bad domain with the field at fault', async () => {
    for (const domain of ['not a domain', 'edura.com'] as const) {
      const r = await h.call('PUT', '/settings/domain', h.adminA, { domain });
      expect(r.statusCode, domain).toBe(400);
      expect(r.json().code).toBe('VALIDATION_FAILED');
    }
  });

  it('goes live only when the TXT record is found, and then answers the public lookup', async () => {
    const domain = domainName();
    const v = await h.ok<View>(h.call('PUT', '/settings/domain', h.adminA, { domain }));
    const value = v.records[0]?.value as string;

    const miss = await h.ok<Verify>(h.call('POST', '/settings/domain/verify', h.adminA));
    expect(miss.check).toEqual({ verified: false, reason: 'txt_missing', routing: false });
    expect(miss.status.state).toBe('pending');
    expect(
      (await h.app.inject({ method: 'GET', url: `/v1/host-lookup/${domain}` })).statusCode,
    ).toBe(404);

    // a TXT record with a different token proves nothing
    txt.set(`_edura-challenge.${domain}`, [
      'edura-domain-verification=00000000000000000000000000000000',
    ]);
    expect(
      (await h.ok<Verify>(h.call('POST', '/settings/domain/verify', h.adminA))).check.verified,
    ).toBe(false);

    dnsDown = true;
    const down = await h.ok<Verify>(h.call('POST', '/settings/domain/verify', h.adminA));
    expect(down.check).toMatchObject({ verified: false, reason: 'dns_error' });
    dnsDown = false;

    txt.set(`_edura-challenge.${domain}`, [value]);
    cname.set(`edura.${domain}`, ['edura.com']);
    const ok = await h.ok<Verify>(h.call('POST', '/settings/domain/verify', h.adminA));
    expect(ok.check).toEqual({ verified: true, reason: 'ok', routing: true });
    expect(ok.status).toMatchObject({ state: 'connected', address: `https://edura.${domain}` });

    const look = await h.app.inject({ method: 'GET', url: `/v1/host-lookup/${domain}` });
    expect(look.statusCode).toBe(200);
    expect(look.json()).toEqual({ code: expect.any(String) });
    expect((await h.ok<View>(h.call('GET', '/settings/domain', h.adminA))).state).toBe('connected');

    // removing it switches the address off at once
    await h.ok<View>(h.call('DELETE', '/settings/domain', h.adminA));
    expect(
      (await h.app.inject({ method: 'GET', url: `/v1/host-lookup/${domain}` })).statusCode,
    ).toBe(404);
  });

  it('lets one organization hold a verified domain, and says so to the other', async () => {
    const domain = domainName();
    const a = await h.ok<View>(h.call('PUT', '/settings/domain', h.adminA, { domain }));
    const b = await h.ok<View>(h.call('PUT', '/settings/domain', h.adminB, { domain }));
    // both are only waiting: nobody owns it yet
    txt.set(`_edura-challenge.${domain}`, [
      a.records[0]?.value as string,
      b.records[0]?.value as string,
    ]);
    await h.ok<Verify>(h.call('POST', '/settings/domain/verify', h.adminA));

    const late = await h.call('POST', '/settings/domain/verify', h.adminB);
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe('DOMAIN_TAKEN');
    // B can no longer newly claim it either
    await h.ok<View>(h.call('DELETE', '/settings/domain', h.adminB));
    const typed = await h.call('PUT', '/settings/domain', h.adminB, { domain });
    expect(typed.statusCode).toBe(409);
    expect(typed.json().code).toBe('DOMAIN_TAKEN');

    await h.ok<View>(h.call('DELETE', '/settings/domain', h.adminA));
    await h.ok<View>(h.call('DELETE', '/settings/domain', h.adminB));
  });

  it('is for people who may manage settings', async () => {
    const t = await h.teacher(h.adminA);
    const r = await h.call('PUT', '/settings/domain', t.cookie, { domain: domainName() });
    expect(r.statusCode).toBe(403);
    expect((await h.call('POST', '/settings/domain/verify', t.cookie)).statusCode).toBe(403);
    expect((await h.call('DELETE', '/settings/domain', t.cookie)).statusCode).toBe(403);
  });
});

describe('requests that arrive from an own domain', () => {
  it('are allowed from exactly https://edura.<verified domain>, and from nowhere else', async () => {
    const domain = domainName();
    const v = await h.ok<View>(h.call('PUT', '/settings/domain', h.adminA, { domain }));
    // not verified yet: refused
    expect((await from(`https://edura.${domain}`, h.adminA)).statusCode).toBe(403);

    txt.set(`_edura-challenge.${domain}`, [v.records[0]?.value as string]);
    await h.ok<Verify>(h.call('POST', '/settings/domain/verify', h.adminA));

    expect((await from(`https://edura.${domain}`, h.adminA)).statusCode).toBe(200);
    for (const origin of [
      `http://edura.${domain}`, // not https
      `https://edura.${domain}:8443`, // a port
      `https://www.${domain}`, // not the edura address
      `https://evil.edura.${domain}`, // deeper name
      `https://edura.${domain}.evil.com`, // look-alike
      `https://edura.${domainName()}`, // a domain nobody verified
      'https://edura.com.evil.org',
    ]) {
      const r = await from(origin, h.adminA);
      expect(r.statusCode, origin).toBe(403);
      expect(r.json().code, origin).toBe('ORIGIN_NOT_ALLOWED');
    }
    await h.ok<View>(h.call('DELETE', '/settings/domain', h.adminA));
    // removed: refused again
    expect((await from(`https://edura.${domain}`, h.adminA)).statusCode).toBe(403);
  });
});

describe('own domains stay off until CUSTOM_DOMAIN_TARGET is set', () => {
  it('says so and refuses a domain, with nothing set', async () => {
    const off = await harness();
    try {
      const v = (await off.call('GET', '/settings/domain', off.adminA)).json() as View;
      expect(v).toMatchObject({ enabled: false, state: 'none', records: [] });
      const r = await off.call('PUT', '/settings/domain', off.adminA, { domain: domainName() });
      expect(r.statusCode).toBe(409);
      expect(r.json().code).toBe('CUSTOM_DOMAIN_UNAVAILABLE');
    } finally {
      await off.close();
    }
  });

  it('SITE_DOMAIN alone (school addresses on) does not switch them on: nothing would serve the domain yet', async () => {
    const off = await harness({ SITE_DOMAIN: 'edura.com' });
    try {
      const v = (await off.call('GET', '/settings/domain', off.adminA)).json() as View;
      expect(v).toMatchObject({ enabled: false, label: 'edura', state: 'none' });
      const r = await off.call('PUT', '/settings/domain', off.adminA, { domain: domainName() });
      expect(r.json().code).toBe('CUSTOM_DOMAIN_UNAVAILABLE');
    } finally {
      await off.close();
    }
  });
});
