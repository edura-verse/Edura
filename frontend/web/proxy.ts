import { type NextRequest, NextResponse } from 'next/server';
import { API_ORIGIN } from './lib/api-origin';

/**
 * Signed-in pages: ask the BACKEND for the session before anything renders, and redirect here
 * instead of mid-render. Pages still call requireSession() (defence in depth); this only makes the
 * common "not signed in" case a clean redirect, which also avoids React's dev-only
 * "cannot have a negative time stamp" crash when a server component redirects mid-render.
 * Fails closed: backend unreachable = signed out.
 */
export async function proxy(req: NextRequest) {
  const cookie = req.headers.get('cookie');
  const me = cookie
    ? await fetch(`${API_ORIGIN}/v1/auth/me`, { headers: { cookie }, cache: 'no-store' })
        .then((r) => (r.ok ? (r.json() as Promise<{ mustChangePassword?: boolean }>) : null))
        .catch(() => null)
    : null;
  if (!me) return NextResponse.redirect(new URL('/login', req.url));
  if (me.mustChangePassword && req.nextUrl.pathname !== '/change-password') {
    return NextResponse.redirect(new URL('/change-password', req.url));
  }
  return NextResponse.next();
}

export const config = {
  // Everything except the public pages (/, /login, /signup), the /api proxy and static assets.
  matcher: ['/((?!$|login|signup|api/|_next/|favicon\\.ico|.*\\.[a-z0-9]+$).+)'],
};
