import Link from 'next/link';
import type { ReactNode } from 'react';
import { PORTAL_ON, PORTAL_PATH } from '../lib/portal-path';
import { getSession } from '../lib/session';
import { EduBackdrop } from './edu-backdrop';
import { Logo } from './icons';
import { PageMotion } from './motion-bits';
import { type SiteLink, SiteMenu } from './site-menu';

/** Header + footer for the public pages. Shows "Dashboard" instead of Sign in/up when signed in. */
export async function SiteShell({ children }: { children: ReactNode }) {
  const signedIn = (await getSession()) !== null;
  const links: SiteLink[] = [
    { label: 'Home', href: '/home' },
    { label: 'How it works', href: '/how-it-works' },
    { label: 'Pricing', href: '/pricing' },
    ...(signedIn
      ? [{ label: 'Dashboard', href: '/dashboard', className: 'btn' }]
      : [
          { label: 'Sign in', href: '/login', className: 'btn secondary' },
          { label: 'Register', href: '/signup', className: 'btn' },
        ]),
  ];
  return (
    <div className="site">
      <EduBackdrop />
      <PageMotion />
      <header className="site-header">
        <div className="container site-bar">
          <Link href="/home" aria-label="Edura home">
            <Logo />
          </Link>
          <nav className="site-nav" aria-label="Site">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className={l.className}>
                {l.label}
              </Link>
            ))}
          </nav>
          {/* Buttons stay in the bar on phones; the menu holds the plain links. */}
          <SiteMenu links={links.filter((l) => !l.className)} />
        </div>
      </header>
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}

/** The footer shared by the public pages and (compact) by the signed-in app. */
export function SiteFooter({ compact = false }: { compact?: boolean }) {
  const year = new Date().getFullYear();
  return (
    <footer className={compact ? 'site-footer compact' : 'site-footer'}>
      <div className="container footer-row">
        {!compact && <Logo />}
        <nav aria-label="Footer">
          <Link href="/how-it-works">How it works</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/how-it-works#guide">Guide</Link>
          <Link href="/home#faq">Questions</Link>
          {/* Edura staff sign-in (spec 2026-11-09). A full page load, so the URL mask stays off. */}
          {!compact && PORTAL_ON && <a href={`/${PORTAL_PATH}`}>Edura internal</a>}
        </nav>
        <small>© {year} Edura</small>
      </div>
    </footer>
  );
}
