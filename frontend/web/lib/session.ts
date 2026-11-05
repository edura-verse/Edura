import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

// Server-side only (reads request cookies). The API address is a server env var, not a public one.
const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:4000';

export interface Session {
  userId: string;
  institutionId: string | null;
  institutionSlug: string | null;
  permissions: string[];
  mfaRequired: boolean;
  mfaVerified: boolean;
}

/**
 * Asks the BACKEND whether this browser has a valid session. The frontend never decides who is
 * logged in: the backend revalidates the session on every request, and this call is only used to
 * choose what to render or where to redirect.
 */
export async function getSession(): Promise<Session | null> {
  const header = (await cookies())
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  if (!header) return null;
  try {
    const res = await fetch(`${API_ORIGIN}/v1/auth/me`, {
      headers: { cookie: header },
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as Session) : null;
  } catch {
    return null; // backend unreachable: treat as signed out, never as signed in
  }
}

/** Call at the top of EVERY page (layouts do not re-run on client navigation). */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect('/login');
  return session;
}
