import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PORTAL_ON, PORTAL_PATH } from '../../lib/portal';
import { Icon, Logo } from '../icons';
import { PageMotion } from '../motion-bits';
import { rgFonts } from '../register-fonts';
import { PortalCrumb, PortalNav } from './portal-nav';
import { SignOut } from './sign-out';
import '../(app)/portal.css';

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
    // The portal's "Register" look (portal.css), in its internal colours: `ops` (Figma 33:562).
    <div className={`app portal rgp ops ${rgFonts}`}>
      <PageMotion />
      <aside className="sidebar" aria-label="Portal">
        <div className="sb-brand">
          <Link href={`${base}/quotes`} aria-label="Edura internal home">
            <Logo />
          </Link>
        </div>
        <div className="sb-school">
          <Icon name="home" size={22} />
          <div>
            <small className="sb-kicker">Edura · internal</small>
            <strong>Edura head office</strong>
            <small>Internal console</small>
          </div>
        </div>
        <p className="sb-label">Staff only</p>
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
          <span>Internal</span> / <PortalCrumb base={base} />
        </p>
        <span className="tb-portal">Staff only</span>
      </header>
      <main className="content">{children}</main>
    </div>
  );
}
