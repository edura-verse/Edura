import { isIP } from 'node:net';

/**
 * Which request header carries the visitor's real IP. In production that is the header the edge
 * proxy sets and visitors cannot forge (Cloudflare: cf-connecting-ip, valid while the origin only
 * accepts Cloudflare traffic, as through Cloudflare Tunnel). Locally there is no edge, so the
 * address Next.js records (x-forwarded-for, the socket address unless the client sent one) is used.
 * Server-side only.
 */
const header = process.env.CLIENT_IP_HEADER?.trim().toLowerCase() || 'x-forwarded-for';

if (process.env.NODE_ENV === 'production' && header === 'x-forwarded-for') {
  // Visitors can write x-forwarded-for themselves: trusting it would let anyone pick an IP and
  // walk past every per-IP rate limit.
  throw new Error(
    'CLIENT_IP_HEADER must name the edge proxy header in production (e.g. cf-connecting-ip)',
  );
}

/** The visitor's IP, or 'unknown' (all such requests then share one rate-limit budget). */
export function clientIp(headers: Headers): string {
  const ip = headers.get(header)?.split(',').at(-1)?.trim() ?? '';
  return isIP(ip) ? ip : 'unknown';
}

/**
 * The rate-limit key for an IP (same rule as the API's ipKey): one IPv6 host usually holds a whole
 * /64, so every address in it shares one key; IPv4 (and IPv4-mapped IPv6) stays the full address.
 */
export function rateKey(ip: string): string {
  const bare = ip.split('%')[0] ?? ''; // drop an IPv6 zone id
  if (isIP(bare) !== 6) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped?.[1]) return mapped[1];
  const [head = '', tail] = bare.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : [];
    const size = rest.length + (rest.at(-1)?.includes('.') ? 1 : 0); // a dotted IPv4 tail is 2 groups
    groups.push(...Array(8 - groups.length - size).fill('0'), ...rest);
  }
  return `${groups
    .slice(0, 4)
    .map((g) => Number.parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}
