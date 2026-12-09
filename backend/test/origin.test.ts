import { describe, expect, it } from 'vitest';
import { originAllowed } from '../src/platform/http/origin.js';

describe('originAllowed', () => {
  const list = ['https://edura.ai'];
  it('allows the listed origins and https school addresses', () => {
    expect(originAllowed('https://edura.ai', list, 'edura.ai')).toBe(true);
    expect(originAllowed('https://beacon.edura.ai', list, 'edura.ai')).toBe(true);
  });
  it('refuses look-alikes, http, deeper names and everything when off', () => {
    for (const o of [
      'http://beacon.edura.ai',
      'https://a.b.edura.ai',
      'https://beacon.edura.ai.evil.com',
      'https://evil-edura.ai',
      'https://bad_code.edura.ai',
      'https://beacon.edura.ai:8443',
      'https://www.edura.ai', // www is not a school: only the listed main origin
    ])
      expect(originAllowed(o, list, 'edura.ai'), o).toBe(false);
    expect(originAllowed('https://beacon.edura.ai', list, undefined)).toBe(false);
  });
});
