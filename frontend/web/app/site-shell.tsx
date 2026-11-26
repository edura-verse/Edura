import Link from 'next/link';
import type { ReactNode } from 'react';
import { PORTAL_ON, PORTAL_PATH } from '../lib/portal-path';
import { getSession } from '../lib/session';
import { EduBackdrop } from './edu-backdrop';
import { Icon, Logo } from './icons';
import { ROLES } from './login/roles';
import { SiteMotion } from './motion-bits';
import { type SiteLink, SiteMenu } from './site-menu';

/** Header + footer for the public pages. Shows "Dashboard" instead of Sign in/up when signed in. */
export async function SiteShell({ children }: { children: ReactNode }) {
  const signedIn = (await getSession()) !== null;
  const links: SiteLink[] = [
    { label: 'Home', href: '/home' },
    { label: 'Features', href: '/home#features' },
    { label: 'How it works', href: '/how-it-works' },
    { label: 'Pricing', href: '/pricing' },
    ...(signedIn
      ? [{ label: 'Dashboard', href: '/dashboard', className: 'btn' }]
      : [
          { label: 'Sign in', href: '/login', className: 'btn secondary' },
          { label: 'Sign up', href: '/signup', className: 'btn' },
        ]),
  ];
  return (
    <div className="site">
      <EduBackdrop />
      <SiteMotion />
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
          <SiteMenu links={links} />
        </div>
      </header>
      <main>{children}</main>
      <SiteFooter />
    </div>
  );
}

const PRODUCT = [
  { label: 'Home', href: '/home' },
  { label: 'Features', href: '/home#features' },
  { label: 'How it works', href: '/how-it-works' },
  { label: 'Multi-campus', href: '/how-it-works#campuses' },
  { label: 'Roles and permissions', href: '/how-it-works#roles' },
  { label: 'Finance', href: '/how-it-works#finance' },
  { label: 'Pricing', href: '/pricing' },
];
const START = [
  { label: 'Register your school', href: '/signup' },
  { label: 'Sign in', href: '/login' },
  { label: 'Getting started guide', href: '/how-it-works#guide' },
  { label: 'Common questions', href: '/home#faq' },
];

/** The detailed footer shared by the public pages and (compact) by the signed-in app. */
export function SiteFooter({ compact = false }: { compact?: boolean }) {
  const year = new Date().getFullYear();
  return (
    <footer className={compact ? 'site-footer compact' : 'site-footer'}>
      <div className="container">
        {!compact && (
          <div className="footer-grid">
            <div className="footer-brand">
              <Logo />
              <p>
                One calm place for attendance, results, fees and timetables, made for schools,
                colleges and academies in Pakistan.
              </p>
              <ul className="footer-badges">
                <li>
                  <Icon name="shield" size={16} /> Two-step verification
                </li>
                <li>
                  <Icon name="lock" size={16} /> Each school's data walled off
                </li>
                <li>
                  <Icon name="search" size={16} /> Help in English, Roman Urdu and Urdu
                </li>
              </ul>
            </div>
            <FooterCol title="Product" links={PRODUCT} />
            <FooterCol
              title="Sign in as"
              links={ROLES.map((r) => ({ label: r.label, href: `/login/${r.slug}` }))}
            />
            <FooterCol title="Get started" links={START} />
          </div>
        )}
        <div className="footer-bottom">
          <span>© {year} Edura. All rights reserved.</span>
          {!compact && <span>Teachers and staff are free; schools pay per student.</span>}
          <nav aria-label="Footer">
            <Link href="/how-it-works">How it works</Link>
            <Link href="/how-it-works#guide">Guide</Link>
            <Link href="/home#faq">Questions</Link>
            {/* Edura staff sign-in (spec 2026-11-09). A full page load, so the URL mask stays off. */}
            {!compact && PORTAL_ON && <a href={`/${PORTAL_PATH}`}>Edura internal</a>}
          </nav>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: { label: string; href: string }[] }) {
  return (
    <nav className="footer-col" aria-label={title}>
      <h2>{title}</h2>
      <ul>
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href}>{l.label}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
