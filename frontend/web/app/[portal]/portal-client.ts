'use client';

/** Browser calls to the portal API through the hidden path (see api/[...path]/route.ts). */
export async function portalSend(
  slug: string,
  method: 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<{ ok: boolean; data: { code?: string; detail?: unknown; [k: string]: unknown } }> {
  try {
    const res = await fetch(`/${slug}/api/${path}`, {
      method,
      credentials: 'same-origin',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    // A gateway in front (Cloudflare) replaces a 502–504 with its own text: no code to read.
    const unreachable = res.status >= 502 && res.status <= 504 ? { code: 'NETWORK' } : {};
    const data = res.status === 204 ? {} : await res.json().catch(() => unreachable);
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { code: 'NETWORK' } };
  }
}

const MESSAGES: Record<string, string> = {
  AUTH_INVALID_CREDENTIALS:
    'That did not match (email, password or code), or the code has expired. Check it or start again.',
  RATE_LIMITED: 'Too many attempts or codes. Wait a while (up to an hour) and try again.',
  AUTH_UNAUTHENTICATED: 'Your portal session has ended. Sign in again.',
  QUOTE_LOCKED: 'This quote is already approved, or has changed. Reload the page.',
  RESOURCE_NOT_FOUND:
    'That quote is no longer waiting for you (it may have been edited or withdrawn).',
  VALIDATION_FAILED: 'Please check what you entered.',
  NETWORK: 'Could not reach the portal service. Is it running?',
};
export const portalMessage = (code?: string) =>
  MESSAGES[code ?? ''] ?? 'Something went wrong. Please try again.';
