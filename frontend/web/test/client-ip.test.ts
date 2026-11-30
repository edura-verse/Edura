import { expect, it } from 'vitest';
import { rateKey } from '../lib/client-ip';

it('rate-limit key: IPv6 by /64, IPv4 as is', () => {
  expect(rateKey('203.0.113.7')).toBe('203.0.113.7');
  expect(rateKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(rateKey('2001:db8:aa:1::1')).toBe('2001:db8:aa:1::/64');
  expect(rateKey('2001:db8:aa:1:dead:beef:0:1')).toBe('2001:db8:aa:1::/64');
  expect(rateKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(rateKey('unknown')).toBe('unknown');
});
