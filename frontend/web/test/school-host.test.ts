import { describe, expect, it } from 'vitest';
import { customDomainFromHost, mainHost, schoolFromHost, siteLabel } from '../lib/school-host';

describe('schoolFromHost', () => {
  const d = 'edura.ai';
  it('finds the school code on a school address', () => {
    expect(schoolFromHost('beacon.edura.ai', d)).toBe('beacon');
    expect(schoolFromHost('BEACON.Edura.AI:443', d)).toBe('beacon');
    expect(schoolFromHost('al-noor-2.edura.ai', d)).toBe('al-noor-2');
  });
  it('is null for the main domain, www, other hosts and bad codes', () => {
    for (const h of [
      'edura.ai',
      'www.edura.ai',
      'a.b.edura.ai',
      'beacon.edura.ai.evil.com',
      'beaconedura.ai',
      'bad_code.edura.ai',
      '-x.edura.ai',
      'x.edura.ai',
      '',
    ])
      expect(schoolFromHost(h, d), h).toBeNull();
    expect(schoolFromHost(null, d)).toBeNull();
  });
  it('is off without a site domain', () => {
    expect(schoolFromHost('beacon.edura.ai', undefined)).toBeNull();
    expect(schoolFromHost('beacon.edura.ai', '')).toBeNull();
  });
  it('works for local testing on localhost', () => {
    expect(schoolFromHost('beacon.localhost:3000', 'localhost')).toBe('beacon');
  });
});

describe('siteLabel', () => {
  it('is the first word of the site domain, or "edura" for a one-word domain', () => {
    expect(siteLabel('edura.com')).toBe('edura');
    expect(siteLabel('Learn.Example.org')).toBe('learn');
    expect(siteLabel('localhost')).toBe('edura');
    expect(siteLabel(undefined)).toBe('edura');
    expect(siteLabel('')).toBe('edura');
  });
});

describe('customDomainFromHost', () => {
  const d = 'edura.com';
  it("finds the organization's own domain behind <label>.<domain>", () => {
    expect(customDomainFromHost('edura.zenithofficial.com', d)).toBe('zenithofficial.com');
    expect(customDomainFromHost('EDURA.Zenithofficial.COM:3100', d)).toBe('zenithofficial.com');
    expect(customDomainFromHost('edura.zenith.co.uk.', d)).toBe('zenith.co.uk');
  });
  it('works for local testing on localhost (the label is then "edura")', () => {
    expect(customDomainFromHost('edura.zenithofficial.com:3100', 'localhost')).toBe(
      'zenithofficial.com',
    );
  });
  it('is null for the product domain, its own names and anything not shaped like an own address', () => {
    for (const h of [
      'edura.com',
      'www.edura.com',
      'beacon.edura.com',
      'edura.edura.com', // under the site domain: a school address, never an own domain
      'zenithofficial.com', // no label in front
      'www.zenithofficial.com', // wrong label
      'edura.localhost', // not a real domain
      'edura.-bad.com',
      'edura.bad_.com',
      'edura.',
      '',
    ]) {
      expect(customDomainFromHost(h, d), h).toBeNull();
    }
    // Only a shape: "edura.com.evil.com" is the own address of the domain "com.evil.com", which the
    // API will say nobody verified.
    expect(customDomainFromHost('edura.com.evil.com', d)).toBe('com.evil.com');
    expect(customDomainFromHost(null, d)).toBeNull();
  });
  it('is off without a site domain', () => {
    expect(customDomainFromHost('edura.zenithofficial.com', undefined)).toBeNull();
    expect(customDomainFromHost('edura.zenithofficial.com', '')).toBeNull();
  });
});

describe('mainHost', () => {
  it('is the site domain, never the host minus its first word', () => {
    // a school address: beacon.edura.com -> edura.com
    expect(mainHost('beacon.edura.com', 'edura.com', true)).toBe('edura.com');
    // an own domain: edura.zenithofficial.com must NOT give zenithofficial.com (their own website)
    expect(mainHost('edura.zenithofficial.com', 'edura.com', true)).toBe('edura.com');
  });
  it('keeps the current port in development only', () => {
    expect(mainHost('edura.zenithofficial.com:3100', 'localhost', false)).toBe('localhost:3100');
    expect(mainHost('beacon.localhost:3000', 'localhost', false)).toBe('localhost:3000');
    expect(mainHost('edura.zenithofficial.com:3100', 'edura.com', true)).toBe('edura.com');
  });
  it('is null while school addresses are off', () => {
    expect(mainHost('beacon.edura.com', undefined, true)).toBeNull();
    expect(mainHost('beacon.edura.com', '', true)).toBeNull();
  });
});
