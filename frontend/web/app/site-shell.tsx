import Link from 'next/link';
import type { ReactNode } from 'react';
import { getSession } from '../lib/session';
import { Logo } from './icons';

/** Header + footer for the public pages. Shows "Dashboard" instead of Sign in/up when signed in. */
export async function SiteShell({ children }: { children: ReactNode }) {
  const signedIn = (await getSession()) !== null;
  return (
    <div className="site">
      <header className="site-header">
        <div className="container site-bar">
          <Link href="/home" aria-label="Edura home">
            <Logo />
          </Link>
          <nav className="site-nav" aria-label="Site">
            <Link href="/home#features">Features</Link>
            <Link href="/how-it-works">How it works</Link>
            {signedIn ? (
              <Link className="btn" href="/dashboard">
                Dashboard
              </Link>
            ) : (
              <>
                <Link className="btn secondary" href="/login">
                  Sign in
                </Link>
                <Link className="btn" href="/signup">
                  Sign up
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="site-footer">
        <div className="container site-bar">
          <Logo />
          <p>Made for schools, colleges and academies in Pakistan.</p>
          <nav aria-label="Footer">
            <Link href="/home#features">Features</Link>
            <Link href="/how-it-works">How it works</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
