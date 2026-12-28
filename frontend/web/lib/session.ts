import { cookies, headers } from 'next/headers';
import { forbidden, redirect, unauthorized } from 'next/navigation';
import { cache } from 'react';
import { API_ORIGIN } from './api-origin';
import { firstRunStep, stepPath } from './first-run';

export interface Session {
  userId: string;
  displayName: string;
  institutionName: string | null;
  institutionId: string | null;
  institutionSlug: string | null;
  /** The school's own colour (#rrggbb) and whether it has a logo (GET /branding/:code/logo). */
  brandColor: string | null;
  hasLogo: boolean;
  /** Changes whenever the settings change; put on the logo's address so a new logo shows at once. */
  brandVersion: number;
  /** A new owner who has not chosen the organization's branding yet (see lib/first-run.ts). */
  mustSetBranding: boolean;
  permissions: string[];
  mfaRequired: boolean;
  mfaVerified: boolean;
  mustChangePassword: boolean;
  /** Must confirm an email and number first (everyone but the Super Admin, spec 2026-12-15 §2.3). */
  mustVerifyEmail: boolean;
  /** "Do this later" is still on offer on the confirm-email screen. */
  canDeferEmail: boolean;
  /** The server can send codes on WhatsApp, so the number is confirmed too. */
  whatsappCodes: boolean;
  /** When an email put off with "Do this later" must be confirmed by (null otherwise). */
  emailDueAt: string | null;
  roles: string[];
  /** Where the member is working now (null at organization level). */
  campus: { id: string; name: string } | null;
  campuses: { id: string; name: string }[];
  orgLevel: boolean;
  canOrgLevel: boolean;
  /** The school's plan (null without a school); features gate menus, the API enforces them. */
  plan: {
    key: string;
    name: string;
    features: string[];
    enrollmentMinor: number;
    monthlyMinor: number;
    /** Still in the free trial (no ads until it ends). */
    trial: boolean;
  } | null;
  /** The organization above this institute (Organization -> Institutes -> Campuses). */
  organization: { id: string; name: string; superAdmin: boolean; institutes: number } | null;
  /** Institutes this person belongs to and can switch between. */
  institutes: { id: string; slug: string; name: string }[];
}

/** Whether the school's plan includes a paid feature (plans.features, migration 0039). */
/** The school's logo and colour for the app bar and report cards (none without a school). */
export const brandOf = (s: Session) =>
  s.institutionSlug
    ? {
        code: s.institutionSlug,
        brandColor: s.brandColor ?? null,
        hasLogo: Boolean(s.hasLogo),
        version: s.brandVersion ?? 0,
      }
    : undefined;

export const hasFeature = (s: Session, feature: string): boolean =>
  s.plan?.features.includes(feature) ?? false;

/**
 * What every backend call from this server carries: the visitor's cookies and real IP (proxy.ts
 * puts the visitor's address in x-forwarded-for, so the API rate-limits each visitor separately).
 */
async function backendHeaders(): Promise<Record<string, string>> {
  const cookie = (await cookies())
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const ip = (await headers()).get('x-forwarded-for');
  return { cookie, ...(ip ? { 'x-forwarded-for': ip } : {}) };
}

/**
 * Asks the BACKEND whether this browser has a valid session. The frontend never decides who is
 * logged in: the backend revalidates the session on every request, and this call is only used to
 * choose what to render or where to redirect.
 */
// React cache(): one backend call per page render, shared by the layout, the page and the site
// shell (each used to ask separately). Never shared between requests or visitors.
export const getSession = cache(async (): Promise<Session | null> => {
  const h = await backendHeaders();
  if (!h.cookie) return null;
  try {
    const res = await fetch(`${API_ORIGIN}/v1/auth/me`, { headers: h, cache: 'no-store' });
    return res.ok ? ((await res.json()) as Session) : null;
  } catch {
    return null; // backend unreachable: treat as signed out, never as signed in
  }
});

/**
 * Call at the top of EVERY page (layouts do not re-run on client navigation). An account that
 * still has a temporary password is sent to change it first. A role that still needs two-step
 * verification is sent to the dashboard, where the pop-up explains why (only the dashboard,
 * security and password pages opt out with allowWithoutMfa). The owner of a new organization is
 * held to two steps before the portal opens: two-step verification, then branding
 * (lib/first-run.ts); only the page that does each step opts out (allowTwoStepSetup, allowBranding).
 */
export async function requireSession(
  opts: {
    allowPasswordChange?: boolean;
    allowWithoutMfa?: boolean;
    allowEmailVerification?: boolean;
    allowTwoStepSetup?: boolean;
    allowBranding?: boolean;
  } = {},
): Promise<Session> {
  const session = await getSession();
  if (!session) unauthorized(); // 401 page (proxy.ts normally sends signed-out visitors to sign in)
  if (session.mustChangePassword && !opts.allowPasswordChange) redirect('/change-password');
  // Then a username account adds its number and email, in a pop-up over the dashboard (the API
  // refuses everything else until then).
  if (session.mustVerifyEmail && !session.mustChangePassword && !opts.allowEmailVerification)
    redirect('/dashboard');
  const step = firstRunStep(session);
  if (step === 'two-step' && !opts.allowTwoStepSetup) redirect(stepPath(step));
  if (step === 'branding' && !opts.allowBranding) redirect(stepPath(step));
  if (session.mfaRequired && !session.mfaVerified && !opts.allowWithoutMfa) {
    redirect('/dashboard?verify=1');
  }
  return session;
}

/** A page that needs a permission: unmet MFA goes to setup, a missing permission shows the 403 page. */
export async function requirePermission(
  permission: string,
  opts: Parameters<typeof requireSession>[0] = {},
): Promise<Session> {
  const session = await requireSession(opts);
  if (!session.permissions.includes(permission)) forbidden();
  return session;
}

/** GET from the backend with the visitor's cookies (server components only). */
export async function apiGet<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_ORIGIN}/v1${path}`, {
      headers: await backendHeaders(),
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/**
 * The current year's classes, labelled "Grade 1 · A": class names repeat across sections, so a bare
 * name would be ambiguous in a dropdown.
 */
export async function apiClasses() {
  const r =
    await apiGet<
      { id: string; name: string; sectionName: string; classTeacherUserId: string | null }[]
    >('/academics/classes');
  return r?.map((c) => ({ ...c, name: `${c.name} · ${c.sectionName}` })) ?? null;
}

/** Shows the 403 page unless the condition holds (the API still checks every request). */
export function forbiddenUnless(ok: boolean): void {
  if (!ok) forbidden();
}

/** A page for students themselves: anyone else sees the 403 page. */
export async function requireStudent(): Promise<Session> {
  const session = await requireSession();
  if (!session.roles.includes('student')) forbidden();
  return session;
}

/** Students and guardians see their own data in each module instead of the staff screens. */
export const isFamily = (s: Session): boolean =>
  s.roles.some((r) => r === 'student' || r === 'guardian');

/** Staff-side access to a module: the module's read permission. */
export const can = (s: Session, permission: string): boolean => s.permissions.includes(permission);
