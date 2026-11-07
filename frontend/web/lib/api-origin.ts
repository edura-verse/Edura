// Server-side only. Never prefix with NEXT_PUBLIC_: anything NEXT_PUBLIC_ is shipped to browsers.
const origin = process.env.API_ORIGIN ?? 'http://localhost:4000';

// Session cookies travel on this hop: in production it must be TLS, unless the API is on this
// same machine (loopback never leaves the host).
if (
  process.env.NODE_ENV === 'production' &&
  !origin.startsWith('https://') &&
  !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)
) {
  throw new Error('API_ORIGIN must be https:// in production (or a loopback address)');
}

export const API_ORIGIN = origin;
