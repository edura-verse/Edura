import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { API_ORIGIN } from './api-origin';
import { mainHost } from './school-host';

export interface SchoolBrand {
  code: string;
  name: string;
  brandColor: string | null;
  hasLogo: boolean;
}

/** The school code of the address this page was opened on (set by proxy.ts), or null. */
export const schoolCode = async () => (await headers()).get('x-edura-school');

/** The school whose own address this page was opened on, or null (main domain, unknown code). */
export const schoolBrand = cache(async (): Promise<SchoolBrand | null> => {
  const code = await schoolCode();
  if (!code) return null;
  const r = await fetch(`${API_ORIGIN}/v1/branding/${encodeURIComponent(code)}`, {
    next: { revalidate: 300 },
  }).catch(() => null);
  return r?.ok ? ((await r.json()) as SchoolBrand) : null;
});

/**
 * For the sign-in pages: the school of this address, or null on the main domain. An address whose
 * school does not exist or is not active is sent to the main domain's sign-in page.
 */
export async function schoolForSignIn(): Promise<SchoolBrand | null> {
  if (!(await schoolCode())) return null;
  const brand = await schoolBrand();
  if (brand) return brand;
  const host = (await headers()).get('host') ?? '';
  const proto = process.env.NODE_ENV === 'production' ? 'https' : 'http';
  redirect(`${proto}://${mainHost(host) ?? host}/login`);
}
