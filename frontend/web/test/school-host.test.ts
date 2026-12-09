import { describe, expect, it } from 'vitest';
import { schoolFromHost } from '../lib/school-host';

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
