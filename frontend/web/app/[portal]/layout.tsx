import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PORTAL_ON, PORTAL_PATH } from '../../lib/portal';

export const metadata = {
  title: 'Edura internal',
  robots: { index: false, follow: false },
};

/** Edura's internal portal. Any address other than PORTAL_PATH is a plain 404. */
export default async function PortalLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ portal: string }>;
}) {
  const { portal } = await params;
  if (!PORTAL_ON || portal !== PORTAL_PATH) notFound();
  return children;
}
