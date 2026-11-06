import type { NextConfig } from 'next';

// Server-side only. Never prefix with NEXT_PUBLIC_: anything NEXT_PUBLIC_ is shipped to browsers.
const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:4000';
const isProd = process.env.NODE_ENV === 'production';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    // ponytail: 'unsafe-inline' scripts/styles until nonce-based CSP is added; tighten before production.
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "connect-src 'self'",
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
  reactStrictMode: true,
  // The browser only ever talks to this origin; /api/* is proxied to the backend, which keeps the
  // API address private and makes session cookies and the backend's Origin check same-origin.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_ORIGIN}/v1/:path*` }];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
