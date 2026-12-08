import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { AppError } from '../../../platform/errors/app-error.js';

/** Every address a webhook may never reach: private, loopback, link-local, shared, test, multicast, reserved. */
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, bits, 'ipv4');
// No ::ffff:0:0/96 entry: BlockList checks IPv4-mapped addresses (::ffff:7f00:1) against the IPv4
// rules above, and such an entry would also match every plain IPv4 address.
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32], // Teredo
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4 (embeds any IPv4 address)
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(net, bits, 'ipv6');

const no = () => new AppError('WEBHOOK_URL_NOT_ALLOWED');
const isBlocked = (address: string) => {
  const v = isIP(address);
  return v === 4 ? blocked.check(address, 'ipv4') : v === 6 ? blocked.check(address, 'ipv6') : true;
};

type Lookup = (
  host: string,
  o: { all: true; verbatim: true },
) => Promise<{ address: string; family: number }[]>;

/**
 * A webhook address must be https on the normal port, carry no credentials, and EVERY address its
 * name resolves to must be public (one private answer is enough to refuse: DNS rebinding).
 */
export async function assertPublicUrl(raw: string, lookup: Lookup = dnsLookup as Lookup) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw no();
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || raw.length > 500) throw no();
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => isBlocked(a.address))) throw no();
  return { host, address: (addrs[0] as { address: string }).address };
}
