// Browser-side helper for writes. The browser only ever talks to this origin (/api is proxied).
const COMMON: Record<string, string> = {
  RATE_LIMITED: 'Too many attempts. Please wait a moment and try again.',
  VALIDATION_FAILED: 'Please check the details you entered.',
  RESOURCE_NOT_FOUND: 'That item was not found. It may have been removed.',
  AUTHZ_PERMISSION_DENIED: 'You do not have permission to do that.',
  STUDENT_NOT_ACTIVE: 'That student is not active yet (their payment is pending).',
  NETWORK: 'Could not reach the server. Please try again.',
};

export async function send(method: 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown) {
  try {
    const res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    > & { code?: string };
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { code: 'NETWORK' } as Record<string, unknown> & { code?: string } };
  }
}

/** Clients branch on the stable error `code`, never on message text (docs/api-errors.md). */
export const messageFor = (code: string | undefined, own: Record<string, string> = {}): string =>
  own[code ?? ''] ?? COMMON[code ?? ''] ?? 'Something went wrong. Please try again.';
