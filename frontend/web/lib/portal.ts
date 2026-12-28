import { cookies } from 'next/headers';

export { isPortalPath, PORTAL_ON, PORTAL_PATH } from './portal-path';

// Internal portal API (server-side only).
export const PORTAL_ORIGIN = process.env.PORTAL_ORIGIN ?? 'http://127.0.0.1:4100';
export const PORTAL_COOKIE = 'edura_portal';

/** GET from the portal API with only the portal cookie (server components). */
export async function portalGet<T>(path: string): Promise<T | null> {
  const token = (await cookies()).get(PORTAL_COOKIE)?.value;
  if (!token) return null;
  try {
    const res = await fetch(`${PORTAL_ORIGIN}/v1/portal${path}`, {
      headers: { cookie: `${PORTAL_COOKIE}=${token}` },
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export interface PortalQuote {
  id: string;
  label: string;
  status: 'submitted' | 'approved' | 'returned';
  institution: string;
  schoolCode: string;
  campus: string;
  createdAt: string;
  createdBy: string;
  pricedOn: string;
  students: number;
  perStudentMinor: number;
  totalMinor: number;
  returnedReason: string | null;
  paymentReference: string | null;
  decidedAt: string | null;
  /** When the school uploaded its proof of payment. */
  proofAt: string | null;
}
