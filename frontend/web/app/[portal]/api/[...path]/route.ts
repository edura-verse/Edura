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
  const names = ['cookie', 'content-type', 'origin', 'user-agent', 'x-forwarded-for'];
  // The read-only MCP endpoint is called by AI apps with a staff key (spec 2026-11-30 §8).
  if (path.length === 1 && path[0] === 'mcp') names.push('authorization', 'accept');
  for (const h of names) {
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
  // A school's proof of payment is an image or PDF: pass the bytes and how to show them.
  for (const h of ['content-type', 'content-disposition', 'x-content-type-options']) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c);
  return new Response(res.status === 204 ? null : await res.arrayBuffer(), {
    status: res.status,
    headers: out,
  });
}

export { forward as DELETE, forward as GET, forward as POST, forward as PUT };
