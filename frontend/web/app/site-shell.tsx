import Link from 'next/link';
import type { ReactNode } from 'react';
import { PORTAL_ON, PORTAL_PATH } from '../lib/portal-path';
import { getSession } from '../lib/session';
import { Logo } from './icons';
import { Arrow } from './register-bits';
import { rgFonts } from './register-fonts';
import { type SiteLink, SiteMenu } from './site-menu';
import './register.css';

/**
 * Header + footer for the public pages, in the "Register" look (Figma "edura": Site Header and
 * Site Footer). Shows "Dashboard" instead of Sign in / Register when signed in.
 */
export async function SiteShell({ children }: { children: ReactNode }) {
  const signedIn = (await getSession()) !== null;
  const links: SiteLink[] = [
    { label: 'How it works', href: '/how-it-works' },
    { label: 'Pricing', href: '/pricing' },
    { label: 'Questions', href: '/home#faq' },
    { label: 'Guide', href: '/how-it-works#guide' },
  ];
  const menu: SiteLink[] = signedIn
    ? [{ label: 'Home', href: '/home' }, ...links]
    : [{ label: 'Home', href: '/home' }, ...links, { label: 'Sign in', href: '/login' }];
  return (
    <div className={`rg ${rgFonts}`}>
      <header>
        <div className="rg-strip">
          <div className="rg-wrap">
            <span className="rg-mono">For schools, academies and colleges across Pakistan</span>
            <span className="rg-urdu" lang="ur" dir="rtl">
              خوش آمدید
            </span>
          </div>
        </div>
        <div className="rg-bar">
          <div className="rg-wrap">
            <Link href="/home" className="rg-logo" aria-label="Edura home">
              <Logo />
            </Link>
            <nav aria-label="Site">
              {links.map((l) => (
                <Link key={l.href} href={l.href}>
                  {l.label}
                </Link>
              ))}
            </nav>
            <div className="rg-bar-actions">
              {signedIn ? (
                <Link className="rg-btn" href="/dashboard">
                  Dashboard
                  <Arrow />
                </Link>
              ) : (
                <>
                  <Link className="rg-link" href="/login">
                    Sign in
                  </Link>
                  <Link className="rg-btn" href="/signup">
                    Register
                    <Arrow />
                  </Link>
                </>
              )}
            </div>
            {/* The links move into this menu on small screens; Register stays in the bar. */}
            <SiteMenu links={menu} />
          </div>
        </div>
      </header>
      <main>{children}</main>
      <footer className="rg-footer">
        <div className="rg-wrap">
          <Link href="/home" className="rg-logo on-dark" aria-label="Edura home">
            <Logo />
          </Link>
          <nav aria-label="Footer">
            <Link href="/how-it-works">How it works</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/how-it-works#guide">Guide</Link>
            <Link href="/home#faq">Questions</Link>
            <Link href="/how-it-works#cookies">Cookies</Link>
            {/* Edura staff sign-in (spec 2026-11-09). A full page load, so the URL mask stays off. */}
            {PORTAL_ON && <a href={`/${PORTAL_PATH}`}>Edura internal</a>}
          </nav>
          <small className="rg-mono">© {new Date().getFullYear()} Edura · Made in Pakistan</small>
        </div>
      </footer>
    </div>
  );
}

/** The signed-in app's compact footer ((app)/layout.tsx). */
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
          <Link href="/how-it-works#cookies">Cookies</Link>
          {!compact && PORTAL_ON && <a href={`/${PORTAL_PATH}`}>Edura internal</a>}
        </nav>
        <small>© {year} Edura</small>
      </div>
    </footer>
  );
}
