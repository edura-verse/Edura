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
