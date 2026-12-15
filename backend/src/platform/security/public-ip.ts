import { BlockList, isIP } from 'node:net';

// Addresses that can never be a real visitor seen through the proxy chain. Seeing one means the
// chain is misconfigured, and scoring it would heat every user at once.
const nonPublic = new BlockList();
nonPublic.addSubnet('0.0.0.0', 8);
nonPublic.addSubnet('10.0.0.0', 8);
nonPublic.addSubnet('127.0.0.0', 8);
nonPublic.addSubnet('169.254.0.0', 16);
nonPublic.addSubnet('172.16.0.0', 12);
nonPublic.addSubnet('192.168.0.0', 16);
nonPublic.addAddress('::', 'ipv6');
nonPublic.addAddress('::1', 'ipv6');
nonPublic.addSubnet('fc00::', 7, 'ipv6');
nonPublic.addSubnet('fe80::', 10, 'ipv6');

/** Documentation ranges (203.0.113.0/24, 2001:db8::/32) count as public on purpose: tests use them. */
export function isPublicIp(ip: string): boolean {
  const bare = ip.split('%')[0] ?? '';
  const family = isIP(bare);
  if (family === 0) return false;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped?.[1]) return !nonPublic.check(mapped[1], 'ipv4');
  return !nonPublic.check(bare, family === 6 ? 'ipv6' : 'ipv4');
}
