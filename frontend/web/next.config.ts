import type { NextConfig } from 'next';
import { API_ORIGIN } from './lib/api-origin';

const isProd = process.env.NODE_ENV === 'production';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Edura's own pages only: camera and microphone for meetings, camera and location for staff face
  // check-in.
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self)' },
  {
    key: 'Content-Security-Policy',
    // ponytail: 'unsafe-inline' scripts/styles until nonce-based CSP is added; tighten before production.
    value: [
      "default-src 'self'",
      // os-s5: Cloudflare Turnstile on the public enquiry form loads its script and frame from here.
      `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"} https://challenges.cloudflare.com`,
      'frame-src https://challenges.cloudflare.com',
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      // Meeting recordings go straight between the browser and R2 through signed links.
      "connect-src 'self' https://*.r2.cloudflarestorage.com",
      "media-src 'self' blob: https://*.r2.cloudflarestorage.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  },
  ...(isProd
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
    : []),
];

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // The ads package (repo-root ads/) ships TypeScript source; Next compiles it.
  transpilePackages: ['@edura/ads'],
  reactStrictMode: true,
  // forbidden() / unauthorized() and their app/forbidden.tsx, app/unauthorized.tsx pages.
  // Course files for Play & Learn are up to 20 MB; the proxy in front of /api buffers 10 MB by default.
  experimental: { authInterrupts: true, proxyClientMaxBodySize: '20mb' },
  // The browser only ever talks to this origin; /api/* is proxied to the backend, which keeps the
  // API address private and makes session cookies and the backend's Origin check same-origin.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_ORIGIN}/v1/:path*` }];
  },
  // Pages that have been taken out of the portal: old bookmarks and stored notification links.
  async redirects() {
    const gone: [string, string][] = [
      ['/requisitions/:path*', '/approvals'],
      ['/admin/approval-rules/:path*', '/approvals'],
      ['/admin/background-tasks', '/dashboard'],
      ['/attendance/:path*', '/academics/attendance'],
      ['/academics/phones', '/academics/attendance'],
      ['/messages/:path*', '/dashboard'],
      ['/communications/:path*', '/dashboard'],
    ];
    return gone.map(([source, destination]) => ({ source, destination, permanent: false }));
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
