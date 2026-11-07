import { isIP } from 'node:net';

/**
 * Which request header carries the visitor's real IP. In production that is the header the edge
 * proxy sets and visitors cannot forge (Cloudflare: cf-connecting-ip, valid while the origin only
 * accepts Cloudflare traffic, as through Cloudflare Tunnel). Locally there is no edge, so the
 * address Next.js records (x-forwarded-for, the socket address unless the client sent one) is used.
 * x-forwarded-for may be named explicitly when the server is reached straight from the platform's
 * front end that appends the real visitor address as the LAST entry (Cloud Run's run.app address
 * does; clientIp reads only that entry). Behind Cloudflare the last entry is Cloudflare's own
 * address, so production behind the edge uses cf-connecting-ip instead.
 * Server-side only.
 */
const configured = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
const header = configured || 'x-forwarded-for';

if (process.env.NODE_ENV === 'production' && !configured) {
  // The deployment must say which header its front end controls; guessing x-forwarded-for wrongly
  // would let visitors pick an IP and walk past every per-IP rate limit.
  throw new Error(
    'CLIENT_IP_HEADER must name the edge proxy header in production (e.g. cf-connecting-ip)',
  );
}

/** The visitor's IP, or 'unknown' (all such requests then share one rate-limit budget). */
export function clientIp(headers: Headers): string {
  const ip = headers.get(header)?.split(',').at(-1)?.trim() ?? '';
  return isIP(ip) ? ip : 'unknown';
}
