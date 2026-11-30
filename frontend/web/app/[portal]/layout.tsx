import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PORTAL_ON, PORTAL_PATH } from '../../lib/portal';
import { PageMotion } from '../motion-bits';
import { SignOut } from './sign-out';

export const metadata = {
  title: 'Edura internal',
  robots: { index: false, follow: false },
};

/** Edura's internal portal. Any address other than the hidden PORTAL_PATH is a plain 404. */
export default async function PortalLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ portal: string }>;
}) {
  const { portal } = await params;
  if (!PORTAL_ON || portal !== PORTAL_PATH) notFound();
  const base = `/${PORTAL_PATH}`;
  return (
    <div className="app portal">
      <PageMotion />
      <header className="topbar">
        <div className="topbar-inner">
          <Link href={`${base}/quotes`} className="topbar-logo">
            <span className="brand">
              edura<span>.</span>
            </span>{' '}
            <small className="muted">internal</small>
          </Link>
          <nav className="topnav" aria-label="Portal">
            <Link href={`${base}/quotes`}>Quotes</Link>
            <Link href={`${base}/plans`}>Plan requests</Link>
            <Link href={`${base}/ai`}>AI usage</Link>
            <Link href={`${base}/ai-apps`}>AI apps</Link>
            <Link href={`${base}/settings`}>Payment settings</Link>
          </nav>
          <SignOut slug={PORTAL_PATH} />
        </div>
      </header>
      <main className="content">{children}</main>
    </div>
  );
}
