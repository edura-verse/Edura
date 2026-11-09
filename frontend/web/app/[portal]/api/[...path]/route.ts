import { notFound } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { PORTAL_ON, PORTAL_ORIGIN, PORTAL_PATH } from '../../../../lib/portal';

/**
 * The portal's browser calls (sign-in, approve, settings...) are forwarded to the portal API on
 * loopback. Only under the hidden path; anything else is a plain 404.
 */
async function forward(
  req: NextRequest,
  { params }: { params: Promise<{ portal: string; path: string[] }> },
) {
  const { portal, path } = await params;
  if (!PORTAL_ON || portal !== PORTAL_PATH) notFound();
  const headers: Record<string, string> = {};
  for (const h of ['cookie', 'content-type', 'origin', 'user-agent', 'x-forwarded-for']) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  const res = await fetch(`${PORTAL_ORIGIN}/v1/portal/${path.map(encodeURIComponent).join('/')}`, {
    method: req.method,
    headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.text(),
    cache: 'no-store',
  }).catch(() => null);
  if (!res) return Response.json({ code: 'NETWORK' }, { status: 502 });
  const out = new Headers({ 'cache-control': 'no-store' });
  const type = res.headers.get('content-type');
  if (type) out.set('content-type', type);
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c);
  return new Response(res.status === 204 ? null : await res.text(), {
    status: res.status,
    headers: out,
  });
}

export { forward as DELETE, forward as GET, forward as POST, forward as PUT };
