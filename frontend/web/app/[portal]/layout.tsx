import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PORTAL_ON, PORTAL_PATH } from '../../lib/portal';
import { Icon, Logo } from '../icons';
import { PageMotion } from '../motion-bits';
import { PortalCrumb, PortalNav } from './portal-nav';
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
      <aside className="sidebar" aria-label="Portal">
        <div className="sb-brand">
          <Link href={`${base}/quotes`} aria-label="Edura internal home">
            <Logo />
          </Link>
          <small>Platform workspace</small>
        </div>
        <div className="sb-school">
          <Icon name="home" size={22} />
          <div>
            <strong>Edura platform</strong>
            <small>Organization network</small>
          </div>
        </div>
        <p className="sb-label">Super admin portal</p>
        <PortalNav base={base} />
        <div className="sb-user">
          <div>
            <strong>Edura staff</strong>
            <small>Platform administrator</small>
          </div>
          <SignOut slug={PORTAL_PATH} />
        </div>
      </aside>
      <header className="topbar">
        <p className="tb-crumbs">
          <span>Edura</span> / <PortalCrumb base={base} />
        </p>
        <span className="tb-portal">Super admin portal</span>
      </header>
      <main className="content">{children}</main>
    </div>
  );
}
