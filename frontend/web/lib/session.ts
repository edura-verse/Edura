import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { API_ORIGIN } from './api-origin';

export interface Session {
  userId: string;
  displayName: string;
  institutionName: string | null;
  institutionId: string | null;
  institutionSlug: string | null;
  permissions: string[];
  mfaRequired: boolean;
  mfaVerified: boolean;
  mustChangePassword: boolean;
  roles: string[];
  /** Where the member is working now (null at organization level). */
  campus: { id: string; name: string } | null;
  campuses: { id: string; name: string }[];
  orgLevel: boolean;
  canOrgLevel: boolean;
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

/**
 * Call at the top of EVERY page (layouts do not re-run on client navigation). An account that
 * still has a temporary password is sent to change it first. A role that still needs two-step
 * verification is sent to the dashboard, where the pop-up explains why (only the dashboard,
 * security and password pages opt out with allowWithoutMfa).
 */
export async function requireSession(
  opts: { allowPasswordChange?: boolean; allowWithoutMfa?: boolean } = {},
): Promise<Session> {
  const session = await getSession();
  if (!session) redirect('/login');
  if (session.mustChangePassword && !opts.allowPasswordChange) redirect('/change-password');
  if (session.mfaRequired && !session.mfaVerified && !opts.allowWithoutMfa) {
    redirect('/dashboard?verify=1');
  }
  return session;
}

/** A page that needs a permission: unmet MFA goes to setup, a missing permission goes home. */
export async function requirePermission(permission: string): Promise<Session> {
  const session = await requireSession();
  if (!session.permissions.includes(permission)) redirect('/dashboard');
  return session;
}

/** GET from the backend with the visitor's cookies (server components only). */
export async function apiGet<T>(path: string): Promise<T | null> {
  const header = (await cookies())
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  try {
    const res = await fetch(`${API_ORIGIN}/v1${path}`, {
      headers: { cookie: header },
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Students and guardians see their own data in each module instead of the staff screens. */
export const isFamily = (s: Session): boolean =>
  s.roles.some((r) => r === 'student' || r === 'guardian');

/** Staff-side access to a module: the module's read permission. */
export const can = (s: Session, permission: string): boolean => s.permissions.includes(permission);
